// @discordjs/ws (1.x and 2.x) clears a gateway socket's error handler when it
// gives up on a connection that is still opening, then connects again. If the
// abandoned socket fails afterwards (the Mac slept, the Wi-Fi dropped), `ws`
// emits 'error' with no listener and Node exits, taking the bot offline.
//
// guardGatewaySockets() gives every `ws` socket a fallback error listener, so
// that failure is logged instead. The library's own handler still gets every
// error while it is set. It has to run before discord.js is loaded, which
// picks up the WebSocket class once.

function guardGatewaySockets(ws = require('ws')) {
  const Original = ws.WebSocket;
  if (Original.guarded) return;
  class GuardedWebSocket extends Original {
    constructor(...args) {
      super(...args);
      this.on('error', (error) => {
        if (!this.onerror) console.warn(`an abandoned Discord connection failed: ${error.code ?? error.message}`);
      });
    }
  }
  GuardedWebSocket.guarded = true;
  ws.WebSocket = GuardedWebSocket;
}

module.exports = { guardGatewaySockets };
