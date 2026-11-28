import Docker from "dockerode";
import net from "net";
import os from "os";

const docker = new Docker({ socketPath: "/var/run/docker.sock" });

let session = {
  state: "stopped",
  gatewayContainer: null,
  ibeamContainer: null,
  gatewayIp: null, 
  lastError: null 
};

// Use the local image we build in docker-compose
const GATEWAY_IMAGE = "local/ibgateway:latest";
// Use the official IBeam image from Docker Hub
const IBEAM_IMAGE = "voyz/ibeam:latest"; 

const API_PORT = 5001; // IBKR CP Gateway Port (Now HTTP)
const IBEAM_PORT = 5000; // IBeam default health port

/**
 * Helper to find the Docker network ID.
 */
async function getCurrentNetworkId() {
    try {
        const containerId = os.hostname();
        const container = docker.getContainer(containerId);
        const data = await container.inspect();
        const networks = data.NetworkSettings.Networks;
        const networkNames = Object.keys(networks);
        if (networkNames.length > 0) {
            return networks[networkNames[0]].NetworkID;
        }
        return 'bridge'; 
    } catch (e) {
        console.warn("[SessionManager] Could not detect current network, defaulting to bridge/host:", e.message);
        return null; 
    }
}

/**
 * Helper to extract IP from container data
 */
function getIpFromInspect(data) {
    try {
        const nets = data.NetworkSettings.Networks;
        const netKey = Object.keys(nets)[0];
        if (netKey && nets[netKey].IPAddress) {
            return nets[netKey].IPAddress;
        }
        return null;
    } catch (e) {
        return null;
    }
}

/**
 * Waits for a TCP port to open on a host.
 */
async function waitForPortAndContainer(host, port, container, timeoutMs = 120000) {
  const start = Date.now();
  let lastError = "";

  while (Date.now() - start < timeoutMs) {
    if (container) {
        try {
            const info = await container.inspect();
            if (!info.State.Running) {
                throw new Error(`Container stopped unexpectedly (Exit Code: ${info.State.ExitCode})`);
            }
        } catch(e) {
             if (e.message.includes('No such container')) throw new Error("Container was removed unexpectedly.");
             // Ignore other ephemeral inspect errors
        }
    }

    try {
        await new Promise((resolve, reject) => {
            const socket = new net.Socket();
            socket.setTimeout(2000); 
            socket.on("connect", () => { socket.destroy(); resolve(); });
            socket.on("error", (err) => { socket.destroy(); reject(err); });
            socket.on("timeout", () => { socket.destroy(); reject(new Error("Socket timeout")); });
            socket.connect(port, host);
        });
        return; // Success
    } catch(e) {
        lastError = e.message;
        await new Promise(r => setTimeout(r, 1000));
    }
  }
  throw new Error(`Timeout waiting for port ${port} on ${host}. Last error: ${lastError}`);
}

export async function startSession({ username, password, pin, mode }) {
  if (session.state !== "stopped" && session.state !== "error") {
    console.log(`[SessionManager] Session already in state: ${session.state}`);
    return;
  }

  session.lastError = null;

  try {
    session.state = "starting";
    await stopSession(); 
    session.state = "starting";

    // 1. Detect Network
    const networkId = await getCurrentNetworkId();
    console.log(`[SessionManager] Detected Network ID: ${networkId}`);

    // --- 2. Start Gateway (Isolated Network Namespace) ---
    console.log("[SessionManager] Starting Gateway Container (HTTP Mode)...");

    const gatewayName = `ibkr-gateway-${Date.now()}`;
    
    const gatewayConfig = {
      Image: GATEWAY_IMAGE,
      name: gatewayName,
      Env: [
        `GATEWAY_USER=${username}`,
        `GATEWAY_PASS=${password}`,
        `GATEWAY_PIN=${pin || ''}`,
        `GATEWAY_MODE=${mode || 'live'}`,
        "ENABLE_API=1",
        `API_PORT=${API_PORT}`, 
        "NO_GUI=1",
        "TRADING_MODE=paper"
      ],
      HostConfig: {
        AutoRemove: false,
        NetworkMode: networkId ? undefined : 'bridge', 
      },
      NetworkingConfig: networkId ? {
          EndpointsConfig: { [networkId]: {} }
      } : undefined
    };

    const gateway = await docker.createContainer(gatewayConfig);
    await gateway.start();
    session.gatewayContainer = gateway;

    const gatewayData = await gateway.inspect();
    const gatewayIp = getIpFromInspect(gatewayData) || "127.0.0.1";
    session.gatewayIp = gatewayIp;
    console.log(`[SessionManager] Gateway IP: ${gatewayIp}`);
    console.log(`[SessionManager] Gateway started.`);

    // --- 3. Start IBeam (Separate Network Namespace) ---
    console.log(`[SessionManager] Starting IBeam Container (Targeting Gateway at http://${gatewayIp}:${API_PORT})...`);
    
    const ibeamConfig = {
      Image: IBEAM_IMAGE,
      name: `ibeam-session-${Date.now()}`,
      Env: [
        `IBEAM_PORT=${IBEAM_PORT}`,
        // Use HTTP protocol here since we disabled SSL in Gateway
        `IBEAM_GATEWAY_BASE_URL=http://${gatewayIp}:${API_PORT}`,
        `IBKR_BASE_URL=http://${gatewayIp}:${API_PORT}/v1/api`,
        "IBKR_CLIENT_ID=1",
        "IHEARTBEAT_MAX_ERRORS=20",
        "IBEAM_LOG_LEVEL=DEBUG",
        "IBEAM_PAGE_LOAD_TIMEOUT=60",
        "IBEAM_GATEWAY_STARTUP=60",
        "IBEAM_REQUEST_RETRIES=10",
        "IBEAM_VERIFY_SSL=False", 
        "IBEAM_STRICT_SSL=False",
        `IBEAM_ACCOUNT=${username}`,
        `IBEAM_PASSWORD=${password}` 
      ],
      HostConfig: {
        NetworkMode: networkId ? undefined : 'bridge', 
        AutoRemove: false
      },
      NetworkingConfig: networkId ? {
          EndpointsConfig: { [networkId]: {} }
      } : undefined
    };

    const ibeam = await docker.createContainer(ibeamConfig);
    await ibeam.start();
    session.ibeamContainer = ibeam;

    // Get IBeam's own IP
    const ibeamData = await ibeam.inspect();
    const ibeamIp = getIpFromInspect(ibeamData);
    console.log(`[SessionManager] IBeam IP: ${ibeamIp}`);
    console.log(`[SessionManager] IBeam started. Authentication sequence initiating...`);

    // --- 4. Wait for Services (Correct Order) ---
    
    // We wait for Gateway Port 5001. Since IBeam is driving the login, 
    // the port should become available and responsive once Gateway initializes.
    console.log(`[SessionManager] Waiting for Gateway Port ${API_PORT} (Timeout: 180s)...`);
    try {
        // Increased timeout to 180s (3 mins) to allow for headless browser login
        await waitForPortAndContainer(gatewayIp, API_PORT, gateway, 180000); 
    } catch(e) {
        const logs = await getContainerLogs(gateway);
        throw new Error(`Gateway start failed (Port ${API_PORT}): ${e.message}. Logs: ${logs}`);
    }

    // Wait for IBeam on its OWN IP
    console.log(`[SessionManager] Waiting for IBeam Port ${IBEAM_PORT} on ${ibeamIp}...`);
    try {
        if (ibeamIp) {
            await waitForPortAndContainer(ibeamIp, IBEAM_PORT, ibeam, 120000);
        } else {
             console.warn("[SessionManager] Could not determine IBeam IP, skipping specific port wait.");
             await new Promise(r => setTimeout(r, 5000));
        }
    } catch(e) {
        const logs = await getContainerLogs(ibeam);
        throw new Error(`IBeam start failed: ${e.message}. Logs: ${logs}`);
    }

    session.state = "connected";
    console.log("[SessionManager] Session Connected Successfully.");

  } catch (e) {
    console.error("[SessionManager] Error starting session:", e.message);
    session.state = "error";
    session.lastError = e.message;
    try { await stopSession(); } catch(err) {} 
  }
}

async function getContainerLogs(container) {
    if (!container) return "No container";
    try {
        const buffer = await container.logs({ stdout: true, stderr: true, tail: 100 });
        let logs = buffer.toString('utf8');
        logs = logs.replace(/[\x00-\x1F\x7F-\x9F]/g, ""); 
        return logs.length > 2000 ? logs.substring(logs.length - 2000) : logs;
    } catch (e) {
        return `Could not fetch logs: ${e.message}`;
    }
}

export async function stopSession() {
  console.log("[SessionManager] Stopping Session...");
  
  const safeStopAndRemove = async (container, name) => {
    if (!container) return;
    try { await container.stop(); } catch (e) {}
    try { 
        await container.remove(); 
        console.log(`[SessionManager] ${name} removed.`);
    } catch (e) {}
  };

  await safeStopAndRemove(session.ibeamContainer, 'IBeam');
  await safeStopAndRemove(session.gatewayContainer, 'Gateway');

  session = {
    state: "stopped",
    gatewayContainer: null,
    ibeamContainer: null,
    gatewayIp: null,
    lastError: session.lastError 
  };
}

export function getStatus() {
  return { 
      state: session.state,
      error: session.lastError,
      gatewayIp: session.gatewayIp 
  };
}