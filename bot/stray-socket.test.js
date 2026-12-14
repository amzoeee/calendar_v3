import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import net from 'node:net';

const require = createRequire(import.meta.url);
const { guardGatewaySockets } = require('./stray-socket.js');
const ws = require('ws');

describe('guardGatewaySockets', () => {
  it('logs a failure on a socket whose error handler was cleared, instead of throwing', async () => {
    guardGatewaySockets(ws);
    guardGatewaySockets(ws); // a second call changes nothing
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Resets the connection mid-handshake, like a dropped network.
    const server = net.createServer((sock) => sock.on('data', () => sock.resetAndDestroy()));
    await new Promise((resolve) => server.listen(0, resolve));
    const socket = new ws.WebSocket(`ws://127.0.0.1:${server.address().port}`);
    socket.onerror = null; // what @discordjs/ws leaves on an abandoned socket
    await new Promise((resolve) => socket.once('close', resolve));
    server.close();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/abandoned Discord connection failed: ECONNRESET/));
    expect(ws.WebSocket.OPEN).toBe(1);
    warn.mockRestore();
  });

  it('leaves errors to the handler while one is set', async () => {
    guardGatewaySockets(ws);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = net.createServer((sock) => sock.on('data', () => sock.resetAndDestroy()));
    await new Promise((resolve) => server.listen(0, resolve));
    const socket = new ws.WebSocket(`ws://127.0.0.1:${server.address().port}`);
    const seen = [];
    socket.onerror = (event) => seen.push(event.error?.code ?? 'error');
    await new Promise((resolve) => socket.once('close', resolve));
    server.close();
    expect(seen).toEqual(['ECONNRESET']);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
