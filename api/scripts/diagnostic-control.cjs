// Connect only to the private Unix socket logged by a diagnostic API instance.
const net = require('node:net'),
  fs = require('node:fs');
const [path, command] = process.argv.slice(2);
if (
  !path ||
  ![
    'metrics',
    'workers4',
    'workers5',
    'semantic350',
    'semantic757',
    'cancel',
  ].includes(command)
) {
  console.error(
    'Usage: node scripts/diagnostic-control.cjs /tmp/trends-diagnostic-.../control.sock metrics|workers4|workers5|semantic350|semantic757|cancel',
  );
  process.exit(1);
}
const stat = fs.lstatSync(path),
  directory = fs.lstatSync(require('node:path').dirname(path));
if (
  !stat.isSocket() ||
  stat.mode & 0o077 ||
  directory.mode & 0o077 ||
  stat.uid !== process.getuid()
)
  throw Error('PRIVATE_SOCKET_UNSAFE');
const socket = net.createConnection(path);
socket.setTimeout(60000, () => socket.destroy(new Error('DIAGNOSTIC_TIMEOUT')));
socket.on('connect', () => socket.write(command + '\n'));
let output = '';
socket.on('data', (chunk) => {
  output += chunk.toString();
  if (output.length > 1024 * 1024) socket.destroy(new Error('DIAGNOSTIC_RESPONSE_TOO_LARGE'));
});
socket.on('end', () => {
  try {
    const response = JSON.parse(output);
    console.log(JSON.stringify(response, null, 2));
    if (response.ok !== true) process.exitCode = 1;
  } catch { console.error('DIAGNOSTIC_RESPONSE_INVALID'); process.exitCode = 1; }
});
socket.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
