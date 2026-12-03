import net from 'node:net';

// Test protocol double; it is not a malware scanner.
export async function startFakeClamd() {
  const server = net.createServer(socket => {
    let buffered = Buffer.alloc(0), started = false, content = [];
    socket.on('data', chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      if (!started) {
        if (buffered.length < 10) return;
        if (buffered.subarray(0, 10).toString() !== 'zINSTREAM\0') return socket.destroy();
        buffered = buffered.subarray(10); started = true;
      }
      while (buffered.length >= 4) {
        const size = buffered.readUInt32BE(0);
        if (buffered.length < 4 + size) return;
        if (size === 0) {
          const data = Buffer.concat(content), infected = data.includes(Buffer.from('TEST-INFECTED'));
          return socket.end(infected ? 'stream: Test-Signature FOUND\0' : data.includes(Buffer.from('TEST-ERROR')) ? 'stream: scanner ERROR\0' : 'stream: OK\0');
        }
        content.push(buffered.subarray(4, 4 + size)); buffered = buffered.subarray(4 + size);
      }
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { port: server.address().port, close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) };
}
