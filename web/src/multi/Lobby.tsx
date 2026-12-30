import { useEffect, useState } from "react";
import { announce } from "../announcer";
import { Button } from "../components/Button";
import { DeckChoice } from "../components/DeckChoice";
import { Icon } from "../components/Icon";
import { isAppleMobile } from "../pwa";
import { Recorder } from "../recorder";
import { LANG_NAME } from "../words";
import { join, leave, saveSettings, setMyDecks, start, type RoomSettings, type RoomView, type User } from "./api";
import { PlayerList } from "./PlayerList";
import styles from "./Room.module.css";

interface Props {
  room: RoomView;
  user: User;
  recorder: Recorder;
  onError: (message: string) => void;
  onLeft: () => void;
}

const LANGS = ["en", "es", "pt"] as const;
const SECONDS = [30, 45, 60, 90, 120];
const TARGETS = [10, 15, 20, 30, 0];
const secsLabel = (s: number) => (s === 60 ? "1 minute" : s === 120 ? "2 minutes" : `${String(s)} seconds`);

async function attempt(fn: () => Promise<unknown>, onError: (m: string) => void) {
  try {
    await fn();
  } catch (e) {
    onError(e instanceof Error ? e.message : "Something went wrong");
  }
}

function NextStep({ room, user, onError }: { room: RoomView; user: User; onError: (message: string) => void }) {
  const isHost = room.host === user.login;
  const isPlayer = room.players.some((p) => p.login === user.login);
  const again = room.phase === "finished";
  const host = room.players.find((p) => p.login === room.host)?.name ?? "The host";
  const count = room.players.length;
  const canStart = count >= 2;

  let title: string;
  let text: string;
  if (!isPlayer) {
    title = again ? "Join the next game" : "Join to play";
    text = `${host} starts the game when everyone's in.`;
  } else if (!isHost) {
    title = "You're in";
    text = `Waiting for ${host} to ${again ? "start a new game" : "start the game"}.`;
  } else if (!canStart) {
    title = "Waiting for players";
    text = "You need at least one more player to start. Send them the invite link.";
  } else {
    title = "Ready when you are";
    text = `${String(count)} players are in. Once the game starts, nobody else can join until it's over.`;
  }

  return (
    <section className={`${styles.panel} ${styles.next}`} aria-labelledby="next-title">
      {/* Read out again whenever it changes, for example when a player joins. */}
      <div role="status" className={styles.nextText}>
        <h2 id="next-title" className={styles.h2}>
          {title}
        </h2>
        <p id="next-detail">{text}</p>
      </div>
      {!isPlayer && (
        <Button
          variant="primary"
          icon="plus"
          onClick={() => {
            void attempt(() => join(room.id), onError);
          }}
        >
          Join this room
        </Button>
      )}
      {isHost && (
        <Button
          variant="primary"
          size="big"
          icon="play"
          aria-disabled={!canStart}
          aria-describedby="next-detail"
          onClick={() => {
            if (canStart) void attempt(() => start(room.id), onError);
            else announce("You need at least one more player to start.");
          }}
        >
          {again ? "Play again" : "Start the game"}
        </Button>
      )}
    </section>
  );
}

const MIC_STAYS_ON = "It stays on until the game ends, so your iPhone or iPad doesn't keep asking. Only your turns are recorded.";

function Microphone({ recorder }: { recorder: Recorder }) {
  const [mic, setMic] = useState<"unknown" | "ready" | "blocked">("unknown");
  // A permission prompt left open is the game's to ask again, not ours to answer later.
  useEffect(
    () => () => {
      recorder.rest();
    },
    [recorder],
  );
  if (mic === "ready") {
    return (
      <div className={styles.field}>
        <p className={styles.micReady}>
          <Icon name="check" size="s" /> Microphone ready
        </p>
        {isAppleMobile() && <p className={styles.note}>{MIC_STAYS_ON}</p>}
      </div>
    );
  }
  return (
    <div className={styles.field}>
      <p className={styles.note}>The judge needs your microphone on your turns. Allow it now so it's ready.</p>
      <Button
        variant="ghost"
        icon="mic"
        className={styles.micButton}
        onClick={() => {
          recorder.prepare().then(
            (stream) => {
              if (!stream) return;
              recorder.rest(); // until your turn
              setMic("ready");
              announce(isAppleMobile() ? `Microphone ready. ${MIC_STAYS_ON}` : "Microphone ready.");
            },
            () => {
              setMic("blocked");
            },
          );
        }}
      >
        Allow microphone
      </Button>
      {mic === "blocked" && (
        <p role="alert" className={styles.note}>
          The microphone is blocked. Allow it in the browser's site settings, or the judge can't hear you.
        </p>
      )}
    </div>
  );
}

export function Lobby({ room, user, recorder, onError, onLeft }: Props) {
  const isHost = room.host === user.login;
  const me = room.players.find((p) => p.login === user.login);
  const s = room.settings;
  const [copied, setCopied] = useState(false);
  const update = (patch: Partial<RoomSettings>) => {
    void attempt(() => saveSettings(room.id, { ...s, ...patch }), onError);
  };
  const link = `${location.origin}/room/${room.id}`;

  return (
    <>
      <NextStep room={room} user={user} onError={onError} />
      <div className={styles.columns}>
        <section className={styles.panel} aria-labelledby="players-title">
          <h2 id="players-title" className={styles.h2}>
            <Icon name="players" size="s" /> Players ({room.players.length})
          </h2>
          <PlayerList players={room.players} host={room.host} me={user.login} showScores={room.phase === "finished"} />
          <div className={styles.share}>
            <label htmlFor="room-link">Invite link</label>
            <div className={styles.row}>
              <input id="room-link" className={styles.input} readOnly value={link} />
              <Button
                variant="ghost"
                icon={copied ? "check" : "list"}
                onClick={() => {
                  navigator.clipboard.writeText(link).then(
                    () => {
                      setCopied(true);
                      announce("Invite link copied.");
                    },
                    () => {
                      onError("Couldn't copy. Select the link and copy it yourself.");
                    },
                  );
                }}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        </section>

        {me && (
          <section className={styles.panel} aria-labelledby="you-title">
            <h2 id="you-title" className={styles.h2}>
              <Icon name="mic" size="s" /> Your settings
            </h2>
            <DeckChoice
              id="my-decks"
              label="Words on your turns"
              value={me.langs ?? null}
              shared={s.langs}
              sharedName="Same as the room"
              onChange={(langs) => {
                void attempt(() => setMyDecks(room.id, langs), onError);
              }}
            />
            {Recorder.supported() && room.judge && <Microphone recorder={recorder} />}
            <Button
              variant="ghost"
              icon="undo"
              className={styles.leave}
              onClick={() => {
                void attempt(async () => {
                  await leave(room.id);
                  onLeft();
                }, onError);
              }}
            >
              Leave room
            </Button>
          </section>
        )}

        <section className={styles.panel} aria-labelledby="rules-title">
          <h2 id="rules-title" className={styles.h2}>
            <Icon name="sliders" size="s" /> Rules
          </h2>
          {isHost ? (
            <div className={styles.form}>
              <fieldset className={styles.group} aria-describedby="decks-hint">
                <legend>
                  <Icon name="cards" size="s" /> Word decks
                </legend>
                <p id="decks-hint" className={styles.note}>
                  For everyone, unless a player picks their own languages for their turns.
                </p>
                <div className={styles.chips}>
                  {LANGS.map((l) => (
                    <label key={l} className={styles.chip} lang={l === "pt" ? "pt-BR" : l}>
                      <input
                        type="checkbox"
                        checked={s.langs.includes(l)}
                        onChange={(e) => {
                          update({
                            langs: e.target.checked ? [...s.langs, l] : s.langs.filter((x) => x !== l),
                          });
                        }}
                      />
                      {LANG_NAME[l]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className={styles.pair}>
                <div className={styles.field}>
                  <label htmlFor="room-secs">
                    <Icon name="timer" size="s" /> Time per card
                  </label>
                  <select
                    id="room-secs"
                    value={s.secs}
                    onChange={(e) => {
                      update({ secs: +e.target.value });
                    }}
                  >
                    {SECONDS.map((n) => (
                      <option key={n} value={n}>
                        {secsLabel(n)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor="room-target">
                    <Icon name="trophy" size="s" /> Play to
                  </label>
                  <select
                    id="room-target"
                    value={s.target}
                    onChange={(e) => {
                      update({ target: +e.target.value });
                    }}
                  >
                    {TARGETS.map((t) => (
                      <option key={t} value={t}>
                        {t ? `${String(t)} points` : "No limit"}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className={styles.field}>
                <label htmlFor="room-judge-lang">
                  <Icon name="judge" size="s" /> Judge speaks in
                </label>
                <select
                  id="room-judge-lang"
                  value={s.judgeLang}
                  onChange={(e) => {
                    update({
                      judgeLang: e.target.value as RoomSettings["judgeLang"],
                    });
                  }}
                >
                  {LANGS.map((l) => (
                    <option key={l} value={l} lang={l === "pt" ? "pt-BR" : l}>
                      {LANG_NAME[l]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <dl className={styles.rules}>
              <dt>Word decks</dt>
              <dd>{s.langs.map((l) => LANG_NAME[l]).join(", ")}, unless a player picks their own</dd>
              <dt>Time per card</dt>
              <dd>{secsLabel(s.secs)}</dd>
              <dt>Play to</dt>
              <dd>{s.target ? `${String(s.target)} points` : "No limit"}</dd>
              <dt>Judge speaks in</dt>
              <dd>{LANG_NAME[s.judgeLang]}</dd>
            </dl>
          )}
          {!room.judge && <p className={styles.note}>No AI judge is set up on the server, so the host decides each turn.</p>}
        </section>
      </div>
    </>
  );
}
