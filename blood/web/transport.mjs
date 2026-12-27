// Only the optional match server advertises this endpoint. The static build
// never contacts it and remains usable without a network connection.
export function connect(game) {
  const endpoint = document.querySelector('meta[name="ovf-match"]')?.content;
  if (!endpoint) return;
  const url = new URL(endpoint, location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  game.load(-7, '{"kind":"available"}');
  let socket, generation = 0;
  function close() {
    generation++;
    const old = socket;
    socket = undefined;
    old?.close();
  }
  function disconnect() {
    close();
    game.load(-7, '{"kind":"closed","text":"The connection to the match ended."}');
  }
  async function table(month = '') {
    const path = new URL('./standings', location.href);
    if (month) path.searchParams.set('month',month);
    const response = await fetch(path, {cache:'no-store'});
    if (!response.ok) throw new Error('Standings unavailable.');
    return response.text();
  }
  async function loadStandings(month) {
    const data = await table(month).catch(()=>'');
    if (game.handle !== null) game.load(-11,data);
  }
  async function open(request) {
    close();
    const attempt = generation;
    if (request.ranked) {
      try { await table(); }
      catch { if (attempt === generation) disconnect(); return; }
      if (attempt !== generation) return;
    }
    const next = socket = new WebSocket(url);
    next.addEventListener('open', () => {
      if (socket === next) next.send(JSON.stringify(request));
    });
    next.addEventListener('message', event => {
      if (socket !== next) return;
      try { game.load(-7, event.data); }
      catch (error) { console.error(error); disconnect(); }
    });
    next.addEventListener('close', () => {
      if (socket === next) disconnect();
    });
  }
  return {
    flush() {
      for (const packet of game.drain()) {
        if (packet.kind === 'ladder') void loadStandings(packet.month);
        else if (packet.kind === 'create' || packet.kind === 'join' || packet.kind === 'watch') void open(packet);
        else if (packet.kind === 'leave') close();
        else if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(packet));
        else disconnect();
      }
    },
    close: disconnect,
  };
}
