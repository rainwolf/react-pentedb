// The game record is the shape the SGF and PGN codecs read and return: {game, player1, player2,
// site, event, round, section, result ('player1' | 'player2' | 'draw' | undefined),
// date 'MM/dd/yyyy', time?, rated?, timeControl?}. The server's shapes differ in both directions,
// so every exported header and every imported game is converted here.

const RESULTS = [undefined, 'player1', 'player2', 'draw']; // indexed by the server's winner

const playerFromServer = (player) =>
  player ? { name: player.name, rating: player.rating || undefined } : undefined;

export function recordFromServer(header) {
  const [year, month, day] = header.playDate ? header.playDate.slice(0, 10).split('-') : [];
  return {
    game: header.game,
    player1: playerFromServer(header.player1),
    player2: playerFromServer(header.player2),
    site: header.site,
    event: header.event,
    round: header.round,
    section: header.section,
    result: RESULTS[header.winner],
    date: day && `${month}/${day}/${year}`,
    rated: undefined, // not sent by the server, nor is timeControl
    timeControl: undefined,
  };
}

// 'MM/dd/yyyy', 'yyyy.MM.dd' or 'yyyy-MM-dd' -> ISO UTC, null for anything else or a day that
// does not exist. The server rejects a whole batch over one date it cannot parse.
function playDateToServer(date, time) {
  const day = String(date ?? '')
    .replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$1-$2')
    .replace(/^(\d{4})\.(\d{2})\.(\d{2})$/, '$1-$2-$3');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const midnight = new Date(`${day}T00:00:00Z`);
  // Date rolls 02/30 over into March instead of rejecting it.
  if (Number.isNaN(midnight.getTime()) || !midnight.toISOString().startsWith(day)) return null;
  // Noon UTC falls on the same day in nearly every time zone.
  const clock = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time) ? time : '12:00:00';
  return `${day}T${clock}Z`;
}

// The import payload for one game. Unknown fields are explicit nulls, never omitted.
export function recordToServer(record, gameId, moves) {
  return {
    game: gameId,
    player1: record.player1?.name ?? null,
    player2: record.player2?.name ?? null,
    winner: Math.max(0, RESULTS.indexOf(record.result)), // parsePgn's 'unknown' is 0 too
    site: record.site ?? null,
    event: record.event ?? null,
    round: record.round ?? null,
    section: record.section ?? null,
    playDate: playDateToServer(record.date, record.time),
    moves,
  };
}
