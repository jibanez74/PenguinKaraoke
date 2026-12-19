import { useActionState, useEffect, useEffectEvent, useState } from "react";
import { useFormStatus } from "react-dom";
import { Announcer } from "../components/Announcer";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/Button";
import { HowToPlay } from "../components/HowToPlay";
import { Icon } from "../components/Icon";
import { InstallPanel } from "../components/InstallPanel";
import { SiteHeader } from "../components/SiteHeader";
import { SoundToggle } from "../components/SoundToggle";
import { usePwa } from "../pwa";
import { linkTo, navigate, roomPath } from "../router";
import { SITE_TITLE } from "../site";
import { createRoom, me, roomsEvents, type RoomSummary, type User } from "./api";
import styles from "./Dashboard.module.css";
import { useStream } from "./useStream";

const parseRooms = (data: unknown): RoomSummary[] | null => (Array.isArray(data) ? (data as RoomSummary[]) : null);

const PHASE: Record<RoomSummary["phase"], { label: string; action: string }> = {
  lobby: { label: "Open, waiting for players", action: "Join" },
  finished: { label: "Game over, open to join", action: "Join" },
  playing: { label: "Playing, locked until it ends", action: "Watch" },
};

/** Form action: create a room, then go to it. Kept outside the component so the React Compiler can compile the page. */
async function createAndOpen(_prev: { error: string }, form: FormData): Promise<{ error: string }> {
  const entry = form.get("name");
  const name = typeof entry === "string" ? entry : "";
  try {
    const id = await createRoom(name);
    navigate(roomPath(id));
    return { error: "" };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't create the room" };
  }
}

function CreateButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={styles.create} aria-disabled={pending}>
      <Icon name="plus" />
      {pending ? "Creating…" : "Create room"}
    </button>
  );
}

export function Dashboard() {
  // undefined: still checking; null: not signed in through Tailscale.
  const [user, setUser] = useState<User | null | undefined>(undefined);
  // The server didn't answer: offline, or Tailscale is off.
  const [unreachable, setUnreachable] = useState(false);
  const { online } = usePwa();
  const check = () => {
    void me().then((u) => {
      setUnreachable(u === "unreachable");
      setUser(u === "unreachable" ? null : u);
    });
  };
  // Asks again when the connection comes back.
  const checkOnMount = useEffectEvent(check);
  useEffect(() => {
    checkOnMount();
  }, [online]);

  const { data: rooms, status } = useStream(user ? roomsEvents : null, parseRooms);

  const [state, createAction] = useActionState(createAndOpen, { error: "" });

  return (
    <div className={styles.page}>
      <title>{SITE_TITLE}</title>
      <SiteHeader>
        {user === undefined && <span className={styles.mePending} aria-hidden="true" />}
        {user && (
          <span className={styles.me}>
            <Avatar name={user.name} picture={user.picture} size="s" />
            <span className={styles.meName}>
              <span className="visually-hidden">Signed in as </span>
              {user.name}
            </span>
          </span>
        )}
        <SoundToggle />
      </SiteHeader>

      <main className={styles.main}>
        <section className={styles.hero} aria-labelledby="page-title">
          <h1 id="page-title" className={styles.title} tabIndex={-1}>
            Sing the word
          </h1>
          <p className={styles.tagline}>Draw a card. Sing a song with that word in it before the buzzer. Everyone plays on their own phone.</p>
        </section>

        <div className={styles.live}>
        {user === undefined && <p className={styles.note}>Checking who you are…</p>}

        {user === null && unreachable && (
          <section className={styles.panel} aria-labelledby="offline-title">
            <h2 id="offline-title" className={styles.h2}>
              <Icon name="players" size="s" /> {online ? "Can't reach the game server" : "You're offline"}
            </h2>
            <p>Rooms need a connection to the game server{online ? ", so check that Tailscale is on" : ""}. The one-phone game below still works.</p>
            <Button icon="restart" className={styles.retry} onClick={check}>
              Try again
            </Button>
          </section>
        )}
        {user === null && !unreachable && (
          <section className={styles.panel} aria-labelledby="signin-title">
            <h2 id="signin-title" className={styles.h2}>
              <Icon name="players" size="s" /> Sign in with Tailscale
            </h2>
            <p>Rooms need to know who's playing. Open this game at its Tailscale address (the one that ends in .ts.net) on a device signed in to your tailnet, and you'll be signed in automatically.</p>
          </section>
        )}

        {user && (
          <div className={styles.grid}>
            <section className={styles.panel} aria-labelledby="create-title">
              <h2 id="create-title" className={styles.h2}>
                <Icon name="mic" size="s" /> Start a room
              </h2>
              <form action={createAction} className={styles.form}>
                <label htmlFor="room-name">Room name</label>
                <div className={styles.row}>
                  <input id="room-name" name="name" type="text" maxLength={40} autoComplete="off" placeholder={`${user.name}'s room`} className={styles.input} />
                  <CreateButton />
                </div>
                <p className={styles.hint}>You'll be the host: you pick the rules and start the game when everyone's in.</p>
                {state.error && (
                  <p role="alert" className={styles.error}>
                    {state.error}
                  </p>
                )}
              </form>
            </section>

            <section className={styles.panel} aria-labelledby="rooms-title" aria-busy={status !== "open"}>
              <h2 id="rooms-title" className={styles.h2}>
                <Icon name="list" size="s" /> Rooms
              </h2>
              {status === "reconnecting" && <p className={styles.note}>Reconnecting…</p>}
              {rooms === null ? (
                <p className={styles.note}>Loading rooms…</p>
              ) : rooms.length === 0 ? (
                <p className={styles.note}>No rooms yet. Start one and invite everyone.</p>
              ) : (
                <ul className={styles.rooms} role="list">
                  {rooms.map((r) => (
                    <li key={r.id} className={styles.room} data-phase={r.phase}>
                      <div className={styles.roomText}>
                        <h3 className={styles.roomName}>{r.name}</h3>
                        <p className={styles.roomMeta}>
                          <span className={styles.badge} data-phase={r.phase}>
                            {PHASE[r.phase].label}
                          </span>{" "}
                          Host: {r.hostName}. {r.players.length === 1 ? "1 player" : `${String(r.players.length)} players`}: {r.players.join(", ")}
                        </p>
                      </div>
                      <a className={styles.go} {...linkTo(roomPath(r.id))} aria-label={`${PHASE[r.phase].action} ${r.name}`}>
                        <Icon name={r.phase === "playing" ? "ear" : "next"} />
                        {PHASE[r.phase].action}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
        </div>

        <section className={styles.panel} aria-labelledby="local-title">
          <h2 id="local-title" className={styles.h2}>
            <Icon name="players" size="s" /> Two of you, one phone?
          </h2>
          <p>Pass one device back and forth, no sign-in needed.</p>
          <a className={styles.local} {...linkTo("/local")}>
            <Icon name="cards" />
            Play on one device
          </a>
        </section>

        <InstallPanel className={styles.panel} titleClassName={styles.h2} />

        <div className={styles.panel}>
          <HowToPlay mode="rooms" />
        </div>
      </main>
      <Announcer />
    </div>
  );
}
