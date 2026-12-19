import { useEffect, useEffectEvent, useRef, useState } from "react";
import { announce } from "../announcer";
import { Announcer } from "../components/Announcer";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { SiteHeader } from "../components/SiteHeader";
import { SoundToggle } from "../components/SoundToggle";
import { Recorder } from "../recorder";
import { linkTo, navigate } from "../router";
import * as sfx from "../sound";
import { me, roomEvents, type RoomView, type User } from "./api";
import { Game } from "./Game";
import { Lobby } from "./Lobby";
import { Results } from "./Results";
import styles from "./Room.module.css";
import { useStream } from "./useStream";

interface RoomMessage {
  room: RoomView | null;
  gone: boolean;
  /** Server clock minus this device's clock, measured when the message arrived. */
  skew: number;
}

const parseRoom = (data: unknown): RoomMessage | null => {
  if (typeof data !== "object" || data === null) return null;
  if ("gone" in data && data.gone === true) return { room: null, gone: true, skew: 0 };
  if ("id" in data && typeof data.id === "string" && "serverNow" in data && typeof data.serverNow === "number") {
    return { room: data as RoomView, gone: false, skew: data.serverNow - Date.now() };
  }
  return null;
};

const PHASE_LABEL: Record<RoomView["phase"], string> = {
  lobby: "Waiting to start",
  playing: "Game on, room locked",
  finished: "Game over",
};

export function RoomPage({ id }: { id: string }) {
  // undefined: still checking; null: not signed in; "unreachable": no answer from the server.
  const [user, setUser] = useState<User | null | "unreachable" | undefined>(undefined);
  useEffect(() => {
    void me().then(setUser);
  }, []);
  const signedIn = typeof user === "object" && user !== null ? user : null;
  const { data, status } = useStream(signedIn ? roomEvents(id) : null, parseRoom);
  const room = data?.room ?? null;
  const [recorder] = useState(() => new Recorder());
  const [error, setError] = useState("");

  useEffect(
    () => () => {
      recorder.release();
    },
    [recorder],
  );

  // The winner fanfare, for everyone in the room.
  const phaseRef = useRef("");
  const onPhase = useEffectEvent(() => {
    if (!room) return;
    const prev = phaseRef.current;
    phaseRef.current = room.phase;
    if (prev === "playing" && room.phase === "finished") {
      sfx.victory();
      const w = room.players.find((p) => p.login === room.winner);
      announce(w ? `${w.name} wins the game!` : "Game over.");
    } else if (prev && prev !== "playing" && room.phase === "playing") {
      announce("The game has started.");
    }
  });
  useEffect(() => {
    onPhase();
  }, [room?.phase]);

  const showError = (message: string) => {
    setError(message);
    announce(message);
  };

  const notFound = data?.gone === true || (status === "closed" && !room);
  const isPlayer = !!(room && signedIn && room.players.some((p) => p.login === signedIn.login));
  const title = room ? `${room.name} · Sing the word` : "Room · Sing the word";

  return (
    <div className={styles.page}>
      <title>{title}</title>
      <SiteHeader>
        {signedIn && (
          <span className={styles.me}>
            <Avatar name={signedIn.name} picture={signedIn.picture} size="s" />
            <span>
              <span className="visually-hidden">Signed in as </span>
              {signedIn.name}
            </span>
          </span>
        )}
        <SoundToggle />
      </SiteHeader>

      <main className={styles.main}>
        <a className={styles.back} {...linkTo("/")}>
          <Icon name="undo" size="s" /> All rooms
        </a>

        {user === "unreachable" && (
          <>
            <h1 className={styles.title}>Can't reach the game server</h1>
            <p>Rooms need a connection, so check that you're online and Tailscale is on, then reload the page.</p>
          </>
        )}

        {user === null && (
          <>
            <h1 className={styles.title}>Sign in with Tailscale</h1>
            <p>Open this game at its Tailscale address (the one that ends in .ts.net) on a device signed in to your tailnet.</p>
          </>
        )}

        {signedIn && notFound && (
          <>
            <h1 className={styles.title}>This room is gone</h1>
            <p>It may have ended a while ago, or the server restarted.</p>
          </>
        )}

        {signedIn && !notFound && !room && <p className={styles.note}>Opening the room…</p>}

        {signedIn && room && (
          <>
            <div className={styles.heading}>
              <h1 className={styles.title}>{room.name}</h1>
              <p className={styles.phase} data-phase={room.phase}>
                {PHASE_LABEL[room.phase]}
              </p>
              {status === "reconnecting" && <p className={styles.note}>Connection lost. Reconnecting…</p>}
            </div>

            {error && (
              <p role="alert" className={styles.error}>
                {error}{" "}
                <button
                  type="button"
                  className={styles.dismiss}
                  onClick={() => {
                    setError("");
                  }}
                >
                  Dismiss
                </button>
              </p>
            )}

            {room.phase === "playing" ? (
              <>
                {!isPlayer && <p className={styles.notice}>This game started before you arrived, so you're watching. You can join when it's over.</p>}
                <Game room={room} user={signedIn} skew={data?.skew ?? 0} recorder={recorder} onError={showError} />
              </>
            ) : (
              <>
                {room.phase === "finished" && <Results room={room} />}
                <Lobby
                  room={room}
                  user={signedIn}
                  recorder={recorder}
                  onError={showError}
                  onLeft={() => {
                    navigate("/");
                  }}
                />
              </>
            )}
          </>
        )}
      </main>
      <Announcer />
    </div>
  );
}
