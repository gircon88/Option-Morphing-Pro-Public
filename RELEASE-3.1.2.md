# 3.1.2 — Windows ZIP release

The unsigned self-extracting portable EXE from 3.1.1 was quarantined by McAfee on one machine. The reported `ti!5C177F37C992` value matches the first 12 hexadecimal characters of that file's SHA-256 hash; the screenshot does not show a malware-family name. The cause of the detection has not been confirmed.

Version 3.1.2 is distributed as a regular ZIP containing the unpacked Electron application. Extract the entire archive to a writable directory, then run `Option Morphing Pro.exe`. No installation is required. Do not run the EXE directly from the archive. To retain 3.1.1 settings, copy the old `data` directory next to the newly extracted EXE before first launch.

The inner EXE remains unsigned. A ZIP package may avoid a detection aimed specifically at the self-extracting launcher, but it cannot guarantee that McAfee will accept the inner EXE or its dependencies. Do not disable scanning or add a blanket exclusion. If McAfee quarantines the new executable, collect the precise detection name and file path and submit the sample to McAfee for analysis before treating it as a false positive. A trusted Authenticode signing certificate is needed for a verifiable publisher identity in future releases.

Verification: 11 automated tests passed; production build succeeded; ZIP directory listing succeeded; packaged application connected to TradingView MCP, discovered 84 tools, and read a quote. McAfee's result on the user's extracted ZIP has not yet been verified.

Archive SHA-256: `C2E4DBE77F7ECFA5D19C16E5736E596C5F824B13B9EA047F50BF1EE252554EC1`

McAfee false-detection submission: https://www.mcafee.com/en-us/consumer-support/dispute-detection-allowlisting.html
