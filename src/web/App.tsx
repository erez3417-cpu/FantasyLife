import { useEffect, useState, type FormEvent } from "react";
import type { GameView } from "../server/db";
import { MAX_HP, type ProposedChange } from "../server/engine/record";

// Sends a request and returns the server's GameView, or throws the server's error message.
async function call(path: string, body?: unknown): Promise<GameView | null> {
  const res = await fetch(path, body === undefined ? undefined : {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}.` }));
  if (!res.ok) throw new Error(data?.error ?? `The server answered ${res.status}.`);
  return data;
}

const hitPoints = (delta: number) => `${delta > 0 ? "+" : ""}${delta} hit points`;

function describe(change: ProposedChange): string {
  switch (change.kind) {
    case "hp":
      return hitPoints(change.delta);
    case "gain_item":
      return `gained ${change.item}`;
    case "lose_item":
      return `lost ${change.item}`;
    case "use_item":
      return [`used ${change.item}`, change.hp !== undefined && hitPoints(change.hp), change.consumed && "used up"]
        .filter(Boolean)
        .join(", ");
  }
}

// One form for every typed request: a text input that Enter submits, disabled while the request is pending,
// keeping what was typed and showing the error when the request fails. An empty submit is ignored unless
// the text is optional (required false).
function Prompt({ label, button, send, required = true }: { label: string; button: string; send: (text: string) => Promise<void>; required?: boolean }) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || (required && !text.trim())) return;
    setPending(true);
    setError("");
    try {
      await send(text);
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={submit} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <input
        aria-label={label}
        placeholder={label}
        value={text}
        disabled={pending}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        style={{ flex: 1, minWidth: 240, padding: 8, fontSize: 16 }}
      />
      <button type="submit" disabled={pending}>{button}</button>
      {error && <p role="alert" style={{ color: "crimson", width: "100%", margin: 0 }}>{error}</p>}
    </form>
  );
}

// Asked in place of the move form once the character is dead. A native button, focused on arrival,
// so Enter or Space answers it. Yes leads to the name form; the dead game stays saved.
function StoryOver({ onNewGame }: { onNewGame: () => void }) {
  return (
    <div role="group" aria-labelledby="story-over">
      <p id="story-over">Your story is over. Start a new game?</p>
      <button type="button" autoFocus onClick={onNewGame}>Yes, start a new game</button>
    </div>
  );
}

// Under each game-master reply: "That's wrong" opens a note form (the note is optional), sent with Enter or "Flag it".
function FlagReply({ flag }: { flag: (note: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" onClick={() => setOpen(true)}>That's wrong</button>;
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
      <div style={{ flex: 1 }}>
        <Prompt label="What's wrong? (optional)" button="Flag it" send={flag} required={false} />
      </div>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
    </div>
  );
}

// "New session": the story and record carry on; the error shows here when the press fails.
function NewSession({ session, start }: { session: number; start: () => Promise<void> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function press() {
    setPending(true);
    setError("");
    try {
      await start();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <p style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span>Session {session}</span>
      <button type="button" disabled={pending} onClick={press}>New session</button>
      {error && <span role="alert" style={{ color: "crimson", width: "100%" }}>{error}</span>}
    </p>
  );
}

const PAGE = { fontFamily: "system-ui, sans-serif", maxWidth: 1200, margin: "2rem auto", padding: "0 1rem" };

export function App() {
  // undefined: still loading; null: no game yet.
  const [game, setGame] = useState<GameView | null | undefined>(undefined);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    call("/api/games/latest").then(setGame, (err) => setLoadError(String(err.message ?? err)));
  }, []);

  if (loadError) return <main style={PAGE}><p role="alert">Could not load the game: {loadError}</p></main>;
  if (game === undefined) return <main style={PAGE}><p>Loading…</p></main>;
  if (game === null)
    return (
      <main style={PAGE}>
        <h1>FantasyLife</h1>
        <p>Name your character to start a game.</p>
        <Prompt label="Character name" button="Start" send={async (name) => setGame(await call("/api/games", { name }))} />
      </main>
    );

  return (
    <GameScreen
      game={game}
      move={async (action) => setGame(await call(`/api/games/${game.id}/moves`, { action }))}
      flag={async (seq, note) => setGame(await call(`/api/games/${game.id}/moves/${seq}/flag`, { note }))}
      newSession={async () => setGame(await call(`/api/games/${game.id}/sessions`, {}))}
      onNewGame={() => setGame(null)}
    />
  );
}

// A loaded game: the story beside the record, with the move form, or the story-over question once the character is dead.
export function GameScreen({ game, move, flag, newSession, onNewGame }: {
  game: GameView;
  move: (action: string) => Promise<void>;
  flag: (seq: number, note: string) => Promise<void>;
  newSession: () => Promise<void>;
  onNewGame: () => void;
}) {
  const { character } = game.record;
  return (
    <main style={{ ...PAGE, display: "flex", gap: 32, alignItems: "flex-start" }}>
      <section style={{ flex: 2, minWidth: 0 }}>
        <h2>Story</h2>
        {game.moves.length === 0 && <p>Your story begins. What do you do?</p>}
        <ol style={{ listStyle: "none", padding: 0 }}>
          {game.moves.map((m, i) => (
            <li key={m.seq} style={{ marginBottom: 16 }}>
              {i > 0 && m.session !== game.moves[i - 1]!.session && (
                <p style={{ borderTop: "1px solid #ccc", color: "#666", paddingTop: 8, margin: "0 0 8px" }}>New session</p>
              )}
              <p style={{ fontWeight: 600, margin: "0 0 4px" }}>&gt; {m.action}</p>
              {m.roll !== null && <p style={{ margin: "0 0 4px", fontStyle: "italic" }}>Luck roll (d20): {m.roll}</p>}
              <p style={{ margin: "0 0 4px" }}>{m.narration}</p>
              {m.applied.length > 0 && (
                <p style={{ margin: "0 0 4px", color: "seagreen" }}>{m.applied.map(describe).join(", ")}</p>
              )}
              {m.refused.map((r, i) => (
                <p key={i} style={{ margin: "0 0 4px", color: "crimson" }}>
                  <strong>Refused</strong>: {describe(r.change)} ({r.reason})
                </p>
              ))}
              {m.flag ? (
                <p style={{ margin: "0 0 4px", color: "darkorange" }}>
                  <strong>Flagged as wrong</strong>{m.flag.note && `: ${m.flag.note}`}
                </p>
              ) : (
                <FlagReply flag={(note) => flag(m.seq, note)} />
              )}
            </li>
          ))}
        </ol>
        {character.dead ? (
          <StoryOver onNewGame={onNewGame} />
        ) : (
          <>
            <Prompt label="What do you do?" button="Send" send={move} />
            <NewSession session={game.session} start={newSession} />
          </>
        )}
      </section>
      <aside style={{ flex: 1, minWidth: 220, border: "1px solid #ccc", borderRadius: 8, padding: "0 16px 16px" }}>
        <h2>Record</h2>
        <p><strong>{character.name}</strong></p>
        <p>{`Hit points: ${character.hp} / ${MAX_HP}`}</p>
        {character.dead && <p role="status"><strong>Dead.</strong></p>}
        <p>Items:</p>
        <ul>
          {character.items.map((item, i) => <li key={i}>{item}</li>)}
          {character.items.length === 0 && <li>nothing</li>}
        </ul>
      </aside>
    </main>
  );
}
