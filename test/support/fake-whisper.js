'use strict';

// A local-only stand-in used by tests. It speaks the tiny whisper-server contract we use.
const http = require('http');

let host = '127.0.0.1';
let port = 0;
let requestPath = '/';
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === '--host') host = process.argv[++i];
  else if (process.argv[i] === '--port') port = Number(process.argv[++i]);
  else if (process.argv[i] === '--request-path') requestPath = process.argv[++i];
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || (req.url !== requestPath && req.url !== requestPath + '/inference')) {
    res.statusCode = 404;
    res.end('{}');
    return;
  }
  let size = 0;
  req.on('data', (chunk) => { size += chunk.length; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ text: process.env.FAKE_WHISPER_TEXT || 'What is the warranty period?' }));
  });
});

server.listen(port, host);

function close() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
