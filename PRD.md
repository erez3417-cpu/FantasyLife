# FantasyLife: a storytelling fantasy role-playing game whose game master never forgets

> **Release:** first release · **Kind:** web app (browser game) · **Owner:** erez3417-cpu

## Problem

The owner and a few friends play free-form fantasy role-playing games online, using a general-purpose AI chat as the game master. Within about 20 moves the AI loses track of the world: earlier decisions, each character's traits, and what each player has collected, won or lost. Dice and resources drift with it, and nothing a player does has lasting weight. The group spends its time correcting the game master instead of playing, and long adventures fall apart.

## Evidence

- The owner's own play: with any general AI chat as game master, the world loses consistency in under 20 moves (forgotten decisions, character traits and inventory).
- Assumption: the forgetting comes from relying on the AI's chat memory, and a record kept by code removes most of it. Validate with the bet's contradiction rate over the first 4 sessions.
- Assumption: the friends will flag contradictions when they see them, so flags are a fair count. Validate by asking the group after session 1 whether they noticed contradictions they didn't flag.

## Why build it, and why now

A general chat holds the whole game in its memory, and its memory runs out. Here the world (characters, hit points, items, places, people, facts) lives in a record kept by code, dice and rules are decided by code, and the AI only narrates on top of it. So the story stays free while the world stays consistent, and a bad decision has real, lasting consequences. Now, because the owner's group already plays this way and hits the same wall every session, and because the bootcamp is the moment to build it with a software factory.

## Users and the job

- **Primary user:** the owner and a few friends, each on a laptop browser, playing sessions of an hour or more.
- **Job:** When we sit down to play an adventure, I want a game master that remembers everything that happened and plays fair, so I can make real choices that matter, including fatal ones.
- **Not for:** players who want a full commercial rulebook, maps and miniatures, or strangers looking for a public game.

## The bet

- **Hypothesis:** If we ship FantasyLife's first release, the owner's group will play long sessions without the world falling apart, because the game master works from a record kept by code instead of its own memory.
- **Signal:** contradictions flagged by players with "That's wrong", per 100 moves, and the length of the longest session. A **move** is one player action plus the game master's reply. A **session** is the moves in one game from its start, or from a player pressing "New session", up to the next "New session"; it has no time limit, however long the pause between moves, and a session with no moves isn't counted.
- **Command:** `bun run stats` prints exactly five lines:
  ```
  sessions: <n>
  moves: <n>
  flagged: <n>
  flagged_per_100_moves: <one decimal>
  longest_session_moves: <n>
  ```
  On an empty database it prints the same five lines with zeros. Phase 1 builds this command.
- **Threshold:** `flagged_per_100_moves` is at most 1.0, and `longest_session_moves` is at least 100, over at least 4 sessions. (Today the world breaks before move 20, roughly 5 or more contradictions per 100 moves.)
- **Window:** the 4 weeks starting the day Phase 4 merges.
- **Wrong if:** `flagged_per_100_moves` is above 3.0, or the group stops after 1 or 2 sessions (consistent but not fun).

## Outcome

- A player starts a game and plays move after move; the game master narrates, and the record beside the story shows every character's hit points and items.
- Dice, hit points, items and death are decided by code; the game master can only propose changes, and impossible ones are refused.
- Late in a long game, the game master still uses facts set early in it.
- The game master has its own hidden story plan and reshapes it when players take the story somewhere more interesting.
- Several friends play the same game together from their own browsers.

## Invariants

- **Code owns the numbers.** Dice, hit points, items, coins and death are decided by code, never by the AI. The AI proposes a change; code applies or refuses it.
- **Facts are never silently lost.** Anything in the world record stays until a recorded move changes it.
- **Death is final.** A character at 0 hit points is dead, and nothing (the game master's story judgment included) brings them back.
- **The story plan is secret.** Players see the story as it unfolds, never the game master's plan.
- **Rules are deterministic.** The same roll and the same record always give the same result, and a test can replay a game's code-decided parts exactly.
- **No key needed to start or test.** The app starts and every test passes with no AI configured; tests never call a real AI.
- **Original game.** Its own light rules and names; no commercial game's name, rules text or characters.

## Acceptance

- [ ] A player starts a game, takes 10 moves, and sees the game master's replies and the record (hit points, items) change only through code-applied changes.
- [ ] A move that tries to use an item the character doesn't have is refused, and the record is unchanged.
- [ ] A character whose hit points reach 0 is shown as dead and can take no further moves.
- [ ] In a 150-move test game, a fact set on move 3 is still in what the game master is given on move 150.
- [ ] A player action that diverges from the story plan produces a new plan version with its reason saved, and players never see the plan.
- [ ] Two players in two browsers join one game by a link and see each other's moves in turn order.
- [ ] `bun run stats` prints the five lines from "The bet", and the numbers match a hand count over a test set of moves and flags.

## Phases

The factory files one phase at a time. Each phase leaves the game playable.

### Phase 1: One hero, one game master

- **Proves:** the anti-forgetting loop runs end to end: player move, code-rolled dice, AI narration, code-applied changes to a saved record, and players can flag contradictions.
- **Outcome:** the player starts a game with one character (name, hit points, a few items), types an action, and the game master replies. When luck matters, code rolls the die and shows it. The game master proposes changes; code applies the possible ones and refuses the rest. The record is shown beside the story. At 0 hit points the character dies for good, and the screen asks "Your story is over. Start a new game?"; yes starts a new game with a fresh character, as many times as the player likes, and the dead game stays saved. Every game-master reply has a "That's wrong" button. A "New session" button starts a new session in the same game, with the story and record carried on unchanged. The game master runs on the owner's signed-in Claude command; with none available, the screen says how to set one up.
- **Acceptance:**
  - [ ] The app starts with one command, and the player can start a game, take moves, and see dice results and record changes beside the story; a refused change leaves the record unchanged.
  - [ ] A character at 0 hit points is shown as dead and further moves are refused.
  - [ ] The story, the record and the flags survive a server restart.
  - [ ] `bun run stats` prints the five lines from "The bet", with zeros on an empty database.
  - [ ] Pressing "New session" starts a new session in the same game without changing the story or record; `bun run stats` counts it as a new session once a move is played in it (pressing twice with no move between adds one session, not two), and a long pause between moves without a press does not.
  - [ ] One command runs every test, using a fake game master, and CI runs it on every pull request.
- **Before Phase 2 is filed:** Phase 1 is merged, and the owner plays 10 moves, flags one reply, restarts the server, and sees the story, record and flag still there and counted by `bun run stats`.

### Phase 2: The long game

- **Proves:** consistency holds at move 150, not just move 15.
- **Outcome:** the record also holds places, people the game master controls, and established facts ("the bridge burned"). Older story is summarized for the game master; facts in the record are never summarized away.
- **Acceptance:**
  - [ ] A 150-move test game with a fake game master shows a fact set on move 3 still in what the game master is given on move 150.
  - [ ] What the game master is given each move stays under a fixed size limit however long the game runs.
  - [ ] The player can see the record's places, people and facts beside the story.
- **Before Phase 3 is filed:** Phase 2 is merged, and the 150-move test passes in CI.

### Phase 3: The story

- **Proves:** the game master tells a story of its own and bends it to the players' choices.
- **Outcome:** at game start the game master writes a hidden story plan (premise, goal, a few open threads). When a player action takes the story somewhere more interesting, the game master revises the plan, and each revision is saved with its reason.
- **Acceptance:**
  - [ ] A new game has a saved story plan, and nothing in the player's screen or the player-facing responses reveals it.
  - [ ] A diverging action in a test game produces plan version 2 with its reason saved.
  - [ ] The game master's replies follow the current plan version; a test shows the latest plan is what it is given.
- **Before Phase 4 is filed:** Phase 3 is merged, and the owner plays a short game, does something unexpected, and sees (in the owner's view of the saved data) a new plan version with a reason.

### Phase 4: Play together

- **Proves:** a group of friends can play one game together, each from their own browser.
- **Outcome:** the owner starts a game and shares a link; each friend joins with a character; moves happen in turn order and appear in every browser. Online play uses an OpenRouter key, with the model chosen in settings.
- **Acceptance:**
  - [ ] Two players in two browsers join one game by its link and see each other's moves within 2 seconds, in turn order.
  - [ ] A player can't move out of turn; the attempt is refused with a message.
  - [ ] With an OpenRouter key and model set, the game master uses them; without a key, online play says how to add one.
- **Before the bet's window starts:** Phase 4 is merged, and the owner and one friend play 10 moves together from two machines.

## Non-goals

- AI players and an agreed-rules setup at game start (the second release).
- Maps, images, sound or voice: text only.
- Accounts, passwords or public matchmaking: friends join by a shared link.
- A full rulebook, or any commercial game's name, rules text or characters.
- Phone apps; a phone browser may work but isn't tested.
- Paid hosting and scaling: Phase 4 serves one small group.
- Using the owner's Claude subscription for online play: online play uses an API key.

## Open questions

- [ ] Confirm: a character starts with 10 hit points and three items, and a luck roll is one 20-sided die. Decided: 10 is also the maximum; healing never takes a character above it. Settle in Phase 1 by playing a few moves.
- [ ] Confirm: the game master decides when a roll is needed, and code rolls it; the game master never invents a roll result.
- [ ] Confirm: during the bet's window the owner runs the game on their own machine and friends reach it through a tunnel or the local network. Settle by picking how friends connect before Phase 4 merges.
- [ ] After a character dies in a multiplayer game, what happens to that player (watch, start a new character in the same game, or leave)? In single-player play (Phases 1 to 3) the game asks the player whether to start a new game, as often as they like, and the dead game stays saved. Settle when Phase 4 is planned.
- [ ] Which OpenRouter model plays the game master online. Settle by trying two models in Phase 4 and keeping the better storyteller.
- [ ] Confirm: FantasyLife is a working name, to be replaced before anything public.
