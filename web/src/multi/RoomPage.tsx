import { useEffect, useEffectEvent, useRef, useState } from "react";
import { announce } from "../announcer";
import { Announcer } from "../components/Announcer";
import { Avatar } from "../components/Avatar";
import { ErrorState } from "../components/ErrorState";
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

const reload = () => {
  location.reload();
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

  const phaseRef = useRef("");
  const onPhase = useEffectEvent(() => {
    if (!room) return;
    const prev = phaseRef.current;
    phaseRef.current = room.phase;
    if (prev === "playing" && room.phase === "finished") {
      const w = room.players.find((p) => p.login === room.winner);
      if (w) sfx.victory();
      announce(w ? `${w.name} wins the game!` : "Game over. Nobody wins this one.");
      // The button that ended the game is gone: don't leave keyboard users at the top of the page.
      if (document.activeElement === document.body) document.getElementById("results-title")?.focus();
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
            <span className={styles.meName}>
              <span className="visually-hidden">Signed in as </span>
              {signedIn.name}
            </span>
          </span>
        )}
        <SoundToggle />
      </SiteHeader>

      <main className={styles.main}>
        {signedIn && !notFound && (
          <a className={styles.back} {...linkTo("/")}>
            <Icon name="undo" size="s" /> All rooms
          </a>
        )}

        {user === "unreachable" && (
          <ErrorState
            word="Offline"
            title="Can't reach the game server"
            actions={[
              { label: "Reload", icon: "restart", to: reload },
              { label: "Play on one device", icon: "cards", to: "/local" },
            ]}
          >
            <p>Rooms need a connection, so check that you're online and Tailscale is on, then reload. The one-phone game works without one.</p>
          </ErrorState>
        )}

        {user === null && (
          <ErrorState word="Backstage" title="Sign in with Tailscale" code={401} actions={[{ label: "Play on one device", icon: "cards", to: "/local" }]}>
            <p>Rooms need to know who's playing. Open the game at its Tailscale address (the one that ends in .ts.net) on a device signed in to your tailnet, and you'll be signed in automatically.</p>
          </ErrorState>
        )}

        {signedIn && notFound && (
          <ErrorState
            word="Gone"
            title="This room is gone"
            code={404}
            actions={[
              { label: "Go to the rooms", icon: "players", to: "/" },
              { label: "Play on one device", icon: "cards", to: "/local" },
            ]}
          >
            <p>Its game may have ended a while ago, or the server restarted. Start a new room from the dashboard.</p>
          </ErrorState>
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
