import { randomBytes, randomInt } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { schulze } from './schulze.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ID_LENGTH = 6;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_OPTIONS = 20;
const MAX_PARTICIPANTS = 200;

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function requireName(value) {
  const name = cleanText(value, 40);
  if (!name) throw new HttpError(400, 'Bitte gib deinen Namen an.');
  return name;
}

function newParticipant(name) {
  return {
    id: randomBytes(6).toString('hex'),
    token: randomBytes(24).toString('hex'),
    name,
    joinedAt: Date.now(),
  };
}

/** Prüft einen Stimmzettel und bringt ihn in die Form [[i, …], …]. */
export function normalizeRanking(ranking, n) {
  const invalid = () => new HttpError(400, 'Ungültiger Stimmzettel.');
  if (!Array.isArray(ranking) || ranking.length === 0) throw invalid();
  const seen = new Set();
  const groups = ranking.map((group) => {
    if (!Array.isArray(group) || group.length === 0) throw invalid();
    return group.map((i) => {
      if (!Number.isInteger(i) || i < 0 || i >= n || seen.has(i)) throw invalid();
      seen.add(i);
      return i;
    }).sort((a, b) => a - b);
  });
  if (seen.size !== n) throw invalid();
  return groups;
}

export class Store {
  constructor(file) {
    this.file = file;
    this.sessions = new Map();
    this.saveTimer = null;
  }

  async load() {
    if (!this.file) return;
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      for (const s of data.sessions ?? []) this.sessions.set(s.id, s);
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Konnte gespeicherte Abstimmungen nicht laden:', err);
    }
    this.purge();
  }

  purge() {
    const now = Date.now();
    for (const [id, s] of this.sessions) {
      if (now - s.createdAt > MAX_AGE_MS) this.sessions.delete(id);
    }
  }

  save() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush().catch((err) => console.error('Speichern fehlgeschlagen:', err));
    }, 300);
  }

  async flush() {
    if (!this.file) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.purge();
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify({ sessions: [...this.sessions.values()] }));
    await rename(tmp, this.file);
  }

  newId() {
    for (;;) {
      let id = '';
      for (let i = 0; i < ID_LENGTH; i++) id += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
      if (!this.sessions.has(id)) return id;
    }
  }

  get(id) {
    const session = this.sessions.get(String(id).toUpperCase());
    if (!session) throw new HttpError(404, 'Diese Abstimmung gibt es nicht (mehr).');
    return session;
  }

  participant(session, token) {
    if (!token) return undefined;
    return session.participants.find((p) => p.token === token);
  }

  create(body) {
    const title = cleanText(body?.title, 120);
    if (!title) throw new HttpError(400, 'Bitte gib an, worüber abgestimmt wird.');

    const options = [];
    const seen = new Set();
    for (const raw of Array.isArray(body?.options) ? body.options : []) {
      const option = cleanText(raw, 80);
      const key = option.toLocaleLowerCase('de');
      if (option && !seen.has(key)) {
        seen.add(key);
        options.push(option);
      }
    }
    if (options.length < 2) throw new HttpError(400, 'Bitte gib mindestens zwei verschiedene Optionen an.');
    if (options.length > MAX_OPTIONS) throw new HttpError(400, `Höchstens ${MAX_OPTIONS} Optionen sind möglich.`);

    const creator = newParticipant(requireName(body?.name));
    const session = {
      id: this.newId(),
      title,
      options,
      status: 'lobby',
      createdAt: Date.now(),
      startedAt: null,
      closedAt: null,
      creatorId: creator.id,
      participants: [creator],
      ballots: {},
    };
    this.sessions.set(session.id, session);
    this.save();
    return { session, participant: creator };
  }

  join(session, body) {
    if (session.status === 'closed') throw new HttpError(409, 'Die Abstimmung ist bereits beendet.');
    if (session.participants.length >= MAX_PARTICIPANTS) throw new HttpError(409, 'Die Abstimmung ist voll.');
    const participant = newParticipant(requireName(body?.name));
    session.participants.push(participant);
    this.save();
    return participant;
  }

  requireParticipant(participant) {
    if (!participant) throw new HttpError(401, 'Du bist dieser Abstimmung noch nicht beigetreten.');
  }

  requireCreator(session, participant) {
    this.requireParticipant(participant);
    if (participant.id !== session.creatorId) {
      throw new HttpError(403, 'Nur die Person, die die Abstimmung angelegt hat, darf das.');
    }
  }

  start(session, participant) {
    this.requireCreator(session, participant);
    if (session.status !== 'lobby') throw new HttpError(409, 'Die Abstimmung wurde schon gestartet.');
    session.status = 'voting';
    session.startedAt = Date.now();
    this.save();
  }

  vote(session, participant, ranking) {
    this.requireParticipant(participant);
    if (session.status !== 'voting') throw new HttpError(409, 'Gerade kann nicht abgestimmt werden.');
    session.ballots[participant.id] = normalizeRanking(ranking, session.options.length);
    this.save();
  }

  close(session, participant) {
    this.requireCreator(session, participant);
    if (session.status !== 'voting') throw new HttpError(409, 'Die Abstimmung läuft gerade nicht.');
    session.status = 'closed';
    session.closedAt = Date.now();
    this.save();
  }

  result(session) {
    const ballots = Object.values(session.ballots);
    const { d, p, ranking, winners } = schulze(session.options.length, ballots);

    // Stimmzettel anonym und zusammengefasst veröffentlichen
    const counts = new Map();
    for (const ballot of ballots) {
      const key = JSON.stringify(ballot);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const grouped = [...counts]
      .map(([key, count]) => ({ ranking: JSON.parse(key), count }))
      .sort((a, b) => b.count - a.count || JSON.stringify(a.ranking).localeCompare(JSON.stringify(b.ranking)));

    return { ballotCount: ballots.length, d, p, ranking, winners, ballots: grouped };
  }

  view(session, me, joinUrl) {
    return {
      id: session.id,
      title: session.title,
      options: session.options,
      status: session.status,
      createdAt: session.createdAt,
      startedAt: session.startedAt,
      closedAt: session.closedAt,
      joinUrl,
      participants: session.participants.map((p) => ({
        id: p.id,
        name: p.name,
        isCreator: p.id === session.creatorId,
        voted: Object.hasOwn(session.ballots, p.id),
      })),
      ballotCount: Object.keys(session.ballots).length,
      me: me
        ? {
            id: me.id,
            name: me.name,
            isCreator: me.id === session.creatorId,
            ballot: session.ballots[me.id] ?? null,
          }
        : null,
      result: session.status === 'closed' ? this.result(session) : null,
    };
  }
}
