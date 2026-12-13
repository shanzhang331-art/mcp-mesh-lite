# Local synthetic benchmark

Run `npm run benchmark` on Node.js 22 or newer, from the project root. The bundled test uses twelve independent local echo requests, each with an artificial 180 ms wait, and compares one worker with six equivalent local subprocesses. Worker startup and tool discovery are excluded from the timed section.

Measured on Linux, Node.js 22.16.0, in a local test container:

| Workers | Elapsed time |
|---|---:|
| 1 | 2,181 ms |
| 6 | 363 ms |

Observed speedup: 6.01×. All twelve requests completed successfully in both runs. These are synthetic results, not measurements of external APIs; real performance depends on backend capacity, latency, CPU, and provider quotas.

Automated integration tests: 13 passed on the same environment. Cross-platform CI is included for future repository runs; the Docker build and third-party client compatibility have not been exercised in this test container.
