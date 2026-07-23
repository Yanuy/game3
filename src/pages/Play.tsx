import type { JSX, RefObject } from 'preact';
import { useRef, useState, useEffect, useCallback } from 'preact/hooks';
import { useRoute, useLocation } from 'preact-iso';
import { Icon } from '@/components/Icon';
import { getGame } from '@/data/catalog';
import { isEmbed, isNative } from '@/data/types';
import type { EmbedGameEntry, NativeGameEntry, LaunchMode } from '@/data/types';
import { audioBus } from '@/engine/audio';
import type { GameHandle, PlayMode } from '@/engine/types';
import { RoomSession } from '@/net/room';
import { randomRoomCode, normalizeCode } from '@/net/protocol';

function useHighScore(id: string): (score: number) => void {
  return useCallback(
    (score: number) => {
      try {
        const key = `arcadia.score.${id}`;
        const prev = Number(localStorage.getItem(key) ?? '0');
        if (score > prev) localStorage.setItem(key, String(score));
      } catch {
        /* ignore */
      }
    },
    [id],
  );
}

/* ------------------------------------------------------------------ */
/* Top chrome shared by every play session                            */
/* ------------------------------------------------------------------ */
function PlayerChrome({
  title,
  glyph,
  onExit,
  rootRef,
  extra,
  children,
}: {
  title: string;
  glyph?: string;
  onExit: () => void;
  rootRef: RefObject<HTMLDivElement>;
  extra?: JSX.Element;
  children: JSX.Element;
}): JSX.Element {
  const [muted, setMuted] = useState(audioBus.muted);
  const [fs, setFs] = useState(false);

  useEffect(() => {
    const onFsChange = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFs = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => undefined);
  }, [rootRef]);

  return (
    <div class="player" ref={rootRef}>
      <div class="player__bar">
        <button class="btn btn--ghost btn--sm" onClick={onExit}>
          <Icon name="back" size={16} /> Exit
        </button>
        <div class="player__title">
          <span aria-hidden="true">{glyph}</span>
          <span>{title}</span>
        </div>
        <div class="player__spacer" />
        {extra}
        <button
          class="icon-btn"
          title={muted ? 'Unmute' : 'Mute'}
          onClick={() => {
            audioBus.resume();
            setMuted(audioBus.toggleMuted());
          }}
        >
          <Icon name={muted ? 'muted' : 'volume'} size={18} />
        </button>
        <button class="icon-btn" title="Fullscreen" onClick={toggleFs}>
          <Icon name={fs ? 'fullscreen-exit' : 'fullscreen'} size={18} />
        </button>
      </div>
      <div class="player__stage">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Embedded HTML5 game                                                */
/* ------------------------------------------------------------------ */
function EmbedStage({ game }: { game: EmbedGameEntry }): JSX.Element {
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, []);

  const sandbox =
    game.sandbox ??
    'allow-scripts allow-same-origin allow-pointer-lock allow-forms allow-popups allow-modals allow-orientation-lock';
  const allow = game.allow ?? 'fullscreen; autoplay; gamepad; accelerometer; gyroscope';

  return (
    <div class="game-host">
      <iframe
        class="embed-frame"
        src={game.url}
        title={game.title}
        sandbox={sandbox}
        allow={allow}
        onLoad={() => setLoaded(true)}
      />
      {!loaded && (
        <div class="overlay-scrim is-dim" style="pointer-events:none;">
          <div class="lobby" style="pointer-events:auto;">
            <div class="room-code" style="font-size:2rem; letter-spacing:normal;">
              {game.glyph} Loading…
            </div>
            <p>Starting {game.title}.</p>
            {slow && (
              <>
                <p style="font-size:0.85rem;">
                  Some sites block embedding. If it doesn’t appear, open it directly:
                </p>
                <a
                  class="btn btn--primary"
                  href={game.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="external" size={16} /> Open in new tab
                </a>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Online lobby                                                       */
/* ------------------------------------------------------------------ */
function Lobby({
  game,
  onReady,
}: {
  game: NativeGameEntry;
  onReady: (session: RoomSession) => void;
}): JSX.Element {
  const [tab, setTab] = useState<'home' | 'host' | 'join'>('home');
  const [code, setCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [status, setStatus] = useState('');
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const sessionRef = useRef<RoomSession | null>(null);
  const required = Math.max(2, game.players.min);

  useEffect(() => {
    return () => {
      // Only close if we didn't hand the session off to the game.
      if (sessionRef.current && !handedOff.current) sessionRef.current.close();
    };
  }, []);
  const handedOff = useRef(false);

  const connect = useCallback(
    async (roomCode: string) => {
      setBusy(true);
      setStatus('Connecting…');
      try {
        const session = await RoomSession.connect({
          code: roomCode,
          max: game.players.max,
          onStatus: (s, detail) => {
            if (s === 'error') setStatus(`Connection failed${detail ? ` (${detail})` : ''}.`);
            if (s === 'full') setStatus('That room is full.');
            if (s === 'closed') setStatus('Disconnected.');
          },
        });
        sessionRef.current = session;
        setCode(session.code);
        setCount(session.playerCount);
        setStatus(session.playerCount >= required ? 'Starting…' : 'Waiting for another player…');
        session.onPresence((c) => {
          setCount(c);
          if (c >= required && !handedOff.current) {
            handedOff.current = true;
            onReady(session);
          } else if (c < required) {
            setStatus('Waiting for another player…');
          }
        });
        if (session.playerCount >= required && !handedOff.current) {
          handedOff.current = true;
          onReady(session);
        }
      } catch (err) {
        setStatus(err instanceof Error ? err.message : 'Could not connect.');
      } finally {
        setBusy(false);
      }
    },
    [game.players.max, required, onReady],
  );

  if (tab === 'home') {
    return (
      <div class="overlay-scrim is-dim">
        <div class="lobby">
          <h3>Play online</h3>
          <p>Host a room and share the code, or join a friend’s. Works over the internet or LAN.</p>
          <div style="display:grid; gap:10px;">
            <button
              class="btn btn--primary btn--block btn--lg"
              onClick={() => {
                const c = randomRoomCode();
                setTab('host');
                void connect(c);
              }}
            >
              <Icon name="globe" size={18} /> Create a room
            </button>
            <button class="btn btn--block btn--lg" onClick={() => setTab('join')}>
              <Icon name="users" size={18} /> Join with a code
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (tab === 'join') {
    return (
      <div class="overlay-scrim is-dim">
        <div class="lobby">
          <h3>Join a room</h3>
          <p>Enter the 4-character code your friend shared.</p>
          <div class="lobby__row">
            <input
              value={joinCode}
              placeholder="CODE"
              maxLength={4}
              autofocus
              onInput={(e) => setJoinCode(normalizeCode((e.target as HTMLInputElement).value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && joinCode.length === 4) void connect(joinCode);
              }}
            />
            <button
              class="btn btn--primary"
              disabled={joinCode.length < 4 || busy}
              onClick={() => void connect(joinCode)}
            >
              Join
            </button>
          </div>
          {status && <p style="margin-top:12px; font-size:0.9rem;">{status}</p>}
          <button class="btn btn--ghost btn--sm" style="margin-top:8px;" onClick={() => setTab('home')}>
            Back
          </button>
        </div>
      </div>
    );
  }

  // host waiting room
  return (
    <div class="overlay-scrim is-dim">
      <div class="lobby">
        <h3>Room ready</h3>
        <p>Share this code with your opponent.</p>
        <div class="room-code">{code || '····'}</div>
        <button
          class="btn btn--sm"
          onClick={() => {
            void navigator.clipboard?.writeText(code);
          }}
        >
          <Icon name="copy" size={14} /> Copy code
        </button>
        <p style="margin-top:16px;">
          <span class={`status-dot ${count >= required ? 'is-on' : ''}`} />
          {status || 'Waiting for another player…'} ({count}/{required})
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Native game host                                                   */
/* ------------------------------------------------------------------ */
function NativeStage({ game, mode }: { game: NativeGameEntry; mode: LaunchMode }): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const { route } = useLocation();
  const reportScore = useHighScore(game.id);
  const [session, setSession] = useState<RoomSession | null>(null);
  const [error, setError] = useState('');
  const needsLobby = mode === 'online' && !session;

  const exit = useCallback(() => route(`/game/${game.id}`), [game.id, route]);

  useEffect(() => {
    if (needsLobby) return;
    const host = hostRef.current;
    if (!host) return;

    let handle: GameHandle | null = null;
    let cancelled = false;

    // Unlock audio on the first interaction inside the stage.
    const unlock = () => audioBus.resume();
    host.addEventListener('pointerdown', unlock, { once: true });
    host.addEventListener('keydown', unlock, { once: true });

    const runtimeMode: PlayMode =
      mode === 'online'
        ? session!.isHost
          ? 'online-host'
          : 'online-guest'
        : mode === 'local'
          ? 'local'
          : 'solo';

    game
      .load()
      .then((mod) => {
        if (cancelled) return;
        handle = mod.default({
          root: host,
          audio: audioBus,
          mode: runtimeMode,
          net: session,
          exit,
          reportScore,
        });
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      });

    return () => {
      cancelled = true;
      host.removeEventListener('pointerdown', unlock);
      host.removeEventListener('keydown', unlock);
      handle?.destroy();
    };
  }, [game, mode, session, needsLobby, exit, reportScore]);

  // Close the room when leaving the native stage entirely.
  useEffect(() => {
    return () => {
      session?.close();
    };
  }, [session]);

  return (
    <PlayerChrome
      title={game.title}
      glyph={game.glyph}
      onExit={exit}
      rootRef={hostRef}
      extra={session ? <NetPill session={session} /> : undefined}
    >
      <div class="game-host" ref={hostRef} tabIndex={0}>
        {needsLobby && <Lobby game={game} onReady={(s) => setSession(s)} />}
        {error && (
          <div class="embed-fallback">
            <h3>Could not load this game.</h3>
            <p>{error}</p>
          </div>
        )}
      </div>
    </PlayerChrome>
  );
}

function NetPill({ session }: { session: RoomSession }): JSX.Element {
  const [rtt, setRtt] = useState(0);
  const [transport, setTransport] = useState(session.transport);
  useEffect(() => {
    const t = window.setInterval(() => setRtt(session.rttMs), 1000);
    const off = session.onTransport((tp) => setTransport(tp));
    return () => {
      clearInterval(t);
      off();
    };
  }, [session]);
  const p2p = transport === 'p2p';
  return (
    <span
      class="net-pill"
      title={p2p ? 'Direct peer-to-peer connection · latency' : 'Relayed connection · latency'}
    >
      <span class="status-dot is-on" />
      {session.code} · <b style={p2p ? 'color:var(--accent-green)' : ''}>{p2p ? 'P2P' : 'Relay'}</b>
      {rtt > 0 ? ` · ${rtt}ms` : ''}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Route entry                                                        */
/* ------------------------------------------------------------------ */
export function Play(): JSX.Element {
  const { params } = useRoute();
  const { query, route } = useLocation();
  const game = getGame(params.id);

  useEffect(() => {
    // Hide page scroll while the immersive player is open.
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  if (!game) {
    route('/browse');
    return <div />;
  }

  if (isEmbed(game)) {
    return (
      <PlayerChromeEmbed game={game} onExit={() => route(`/game/${game.id}`)} />
    );
  }

  if (isNative(game)) {
    const mode = (query.mode as LaunchMode) || 'solo';
    return <NativeStage game={game} mode={mode} />;
  }
  return <div />;
}

function PlayerChromeEmbed({
  game,
  onExit,
}: {
  game: EmbedGameEntry;
  onExit: () => void;
}): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <PlayerChrome
      title={game.title}
      glyph={game.glyph}
      onExit={onExit}
      rootRef={rootRef}
      extra={
        <a
          class="icon-btn"
          href={game.url}
          target="_blank"
          rel="noopener noreferrer"
          title="Open in new tab"
        >
          <Icon name="external" size={18} />
        </a>
      }
    >
      <EmbedStage game={game} />
    </PlayerChrome>
  );
}
