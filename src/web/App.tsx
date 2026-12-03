import { useEffect, useState, type FormEvent } from "react";
import type { GameState, MoveQuestion } from "../server/app";
import { MAX_HP, type HitPointChange, type ProposedChange } from "../server/engine/record";

// Sends a request and returns the server's GameState, or throws the server's error message.
async function call(path: string, body?: unknown): Promise<GameState | null> {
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

// What a change does to the items; null for one that only changes hit points.
function itemEffect(change: ProposedChange): string | null {
  switch (change.kind) {
    case "hp":
      return null;
    case "gain_item":
      return `gained ${change.item}`;
    case "lose_item":
      return `lost ${change.item}`;
    case "use_item":
      return change.consumed ? `used ${change.item}, used up` : `used ${change.item}`;
  }
}

// A proposed change with the amount it asked for. Only for refused changes, which never happened:
// what an applied change did to hit points is read from the records (see hpLine).
function describe(change: ProposedChange): string {
  const hp = change.kind === "hp" ? change.delta : change.kind === "use_item" ? change.hp : undefined;
  return [itemEffect(change), hp !== undefined && hitPoints(hp)].filter(Boolean).join(", ");
}

// What a move actually did to hit points, and the total it left.
function hpLine({ change, now }: HitPointChange): string {
  if (change === 0 && now === MAX_HP) return "+0 hit points, already at full health";
  return `${change === 0 ? "+0 hit points" : hitPoints(change)} (now ${now} / ${MAX_HP})`;
}

// The line under a saved move for what reached the record: its item changes, then its hit point change.
const effects = (applied: ProposedChange[], hp: HitPointChange | null) =>
  [...applied.map(itemEffect), hp && hpLine(hp)].filter(Boolean).join(", ");

// One form for every typed request: a text input that Enter submits, disabled while the request is pending,
// keeping what was typed and showing the error when the request fails. An empty submit is ignored unless
// the text is optional (required false). initial: the text and error to start with, when a request about that
// text failed before this form was shown (an answer to a question about it).
function Prompt({ label, button, send, required = true, initial }: {
  label: string;
  button: string;
  send: (text: string) => Promise<void>;
  required?: boolean;
  initial?: { text: string; error: string };
}) {
  const [text, setText] = useState(initial?.text ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(initial?.error ?? "");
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

// Asked in place of the move form when the move would use up an item for less than its effect; nothing is
// saved until the player answers. Native buttons, the first focused on arrival, so Enter, Space and Tab answer it.
// When the answer fails, onFail gets the server's message.
function UseAnyway({ question, hp, answer, onFail }: {
  question: MoveQuestion;
  hp: number;
  answer: (a: "use" | "keep") => Promise<void>;
  onFail: (error: string) => void;
}) {
  const [pending, setPending] = useState(false);
  async function choose(a: "use" | "keep") {
    setPending(true);
    try {
      await answer(a);
    } catch (err) {
      onFail(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <div role="group" aria-labelledby="use-anyway">
      <p style={{ fontWeight: 600, margin: "0 0 4px" }}>&gt; {question.action}</p>
      <div id="use-anyway">
        {question.shortfalls.map(({ change, effect }, i) => (
          <p key={i} style={{ margin: "0 0 4px" }}>
            {`You're at ${hp} / ${MAX_HP} hit points, so the ${change.item} would ${effect === 0 ? "do nothing" : `heal only ${effect}`}.`}
          </p>
        ))}
        <p>Drink it anyway, or keep it?</p>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" autoFocus disabled={pending} onClick={() => choose("use")}>Drink it anyway</button>
        <button type="button" disabled={pending} onClick={() => choose("keep")}>Keep it</button>
      </div>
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
  const [game, setGame] = useState<GameState | null | undefined>(undefined);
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
      answer={async (a) => setGame(await call(`/api/games/${game.id}/moves/answer`, { answer: a }))}
      flag={async (seq, note) => setGame(await call(`/api/games/${game.id}/moves/${seq}/flag`, { note }))}
      newSession={async () => setGame(await call(`/api/games/${game.id}/sessions`, {}))}
      onNewGame={() => setGame(null)}
    />
  );
}

// A loaded game: the story beside the record, with the move form, the question about a move that would waste
// an item, or the story-over question once the character is dead.
export function GameScreen({ game, move, answer, flag, newSession, onNewGame }: {
  game: GameState;
  move: (action: string) => Promise<void>;
  answer: (a: "use" | "keep") => Promise<void>;
  flag: (seq: number, note: string) => Promise<void>;
  newSession: () => Promise<void>;
  onNewGame: () => void;
}) {
  const { character } = game.record;
  // Set when an answer failed: the move form comes back with the action and the error, until a move succeeds.
  const [retry, setRetry] = useState<{ text: string; error: string } | null>(null);
  const send = async (action: string) => {
    await move(action);
    setRetry(null);
  };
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
              {m.applied.length > 0 && <p style={{ margin: "0 0 4px", color: "seagreen" }}>{effects(m.applied, m.hp)}</p>}
              {m.kept.map((k, i) => (
                <p key={i} style={{ margin: "0 0 4px" }}>{`You kept the ${k.item}.`}</p>
              ))}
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
            {game.question && !retry ? (
              <UseAnyway
                question={game.question}
                hp={character.hp}
                answer={answer}
                onFail={(error) => setRetry({ text: game.question!.action, error })}
              />
            ) : (
              <Prompt key={retry ? "retry" : "move"} label="What do you do?" button="Send" send={send} initial={retry ?? undefined} />
            )}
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
