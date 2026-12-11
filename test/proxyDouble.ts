import { createServer } from 'http';
import { AddressInfo, connect } from 'net';

// A forward proxy double. It tunnels CONNECT requests to local targets and
// rejects all other requests. It records the target of each request.
export const startProxy = async () => {
  const targets: string[] = [];
  const proxy = createServer((request, response) => {
    targets.push(request.url!);
    response.writeHead(502).end();
  });
  proxy.on('connect', (request, client, head) => {
    targets.push(request.url!);
    const [host, port] = request.url!.split(':');
    if (host !== '127.0.0.1') {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const target = connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      target.write(head);
      target.pipe(client).pipe(target);
    });
    target.on('error', () => client.destroy());
    client.on('error', () => target.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));

  return {
    targets,
    url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    close: () => {
      proxy.closeAllConnections();
      return new Promise((resolve) => proxy.close(resolve));
    }
  };
};
