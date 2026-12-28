import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { ErrorState } from "../components/ErrorState";
import { Icon } from "../components/Icon";
import { Page, Panel } from "../components/Page";
import pageStyles from "../components/Page.module.css";
import { usePwa } from "../pwa";
import { linkTo, navigate, roomPath } from "../router";
import { createRoom, join, roomsEvents, type RoomSummary } from "./api";
import { refreshMe, useMe } from "./me";
import styles from "./RoomsPage.module.css";
import { useStream } from "./useStream";

const parseRooms = (data: unknown): RoomSummary[] | null => (Array.isArray(data) ? (data as RoomSummary[]) : null);

const PHASE: Record<RoomSummary["phase"], string> = {
  lobby: "Open to join",
  finished: "Game over, open to join",
  playing: "Playing, locked until it ends",
};

/** Joining is safe to repeat, so Join always joins, then opens the room. */
async function joinAndOpen(id: string): Promise<string> {
  try {
    await join(id);
    navigate(roomPath(id));
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : "Couldn't join that room";
  }
}

/** Form action: create a room, then go to it. Kept outside the component so the React Compiler can compile the page. */
async function createAndOpen(_prev: { error: string }, form: FormData): Promise<{ error: string }> {
  const entry = form.get("name");
  const name = typeof entry === "string" ? entry : "";
  try {
    const id = await createRoom(name);
    navigate(roomPath(id));
    return { error: "" };
  } catch (e) {
    return {
      error: e instanceof Error ? e.message : "Couldn't create the room",
    };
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

export function RoomsPage() {
  const { user, unreachable } = useMe();
  const { online } = usePwa();
  const { data: rooms, status } = useStream(user ? roomsEvents : null, parseRooms);
  const [state, createAction] = useActionState(createAndOpen, { error: "" });
  const [joinError, setJoinError] = useState("");
  const onePhone = {
    label: "Play on one phone",
    icon: "cards",
    to: "/local",
  } as const;

  return (
    <Page title="Rooms · Sing the word" heading="Rooms" intro="Everyone plays on their own phone. Start a room and invite everyone, or join one below.">
      <div className={styles.live}>
        {user === undefined && <p className={pageStyles.note}>Checking who you are…</p>}

        {user === null && unreachable && (
          <ErrorState
            compact
            word="Offline"
            title={online ? "Can't reach the game server" : "You're offline"}
            actions={[
              {
                label: "Try again",
                icon: "restart",
                to: () => void refreshMe(),
              },
              onePhone,
            ]}
          >
            <p>
              Rooms need a connection to the game server
              {online ? ", so check that Tailscale is on" : ""}. The one-phone game still works.
            </p>
          </ErrorState>
        )}
        {user === null && !unreachable && (
          <ErrorState compact word="Backstage" title="Sign in with Tailscale" code={401} actions={[onePhone]}>
            <p>Rooms need to know who's playing. Open the game at its Tailscale address (the one that ends in .ts.net) on a device signed in to your tailnet, and you'll be signed in automatically.</p>
            <p>The one-phone game works without signing in.</p>
          </ErrorState>
        )}

        {user && (
          <div className={pageStyles.grid}>
            <Panel title="Start a room" icon="mic">
              <form action={createAction} className={styles.form}>
                <label htmlFor="room-name">Room name</label>
                <div className={styles.row}>
                  <input id="room-name" name="name" type="text" maxLength={40} autoComplete="off" placeholder={`${user.name}'s room`} className={styles.input} />
                  <CreateButton />
                </div>
                <p className={pageStyles.note}>You'll be the host: you pick the rules and start the game when everyone's in.</p>
                {state.error && (
                  <p role="alert" className={styles.error}>
                    {state.error}
                  </p>
                )}
              </form>
            </Panel>

            <Panel title="Open rooms" icon="list" busy={status !== "open"}>
              {status === "reconnecting" && <p className={pageStyles.note}>Reconnecting…</p>}
              {rooms === null ? (
                <p className={pageStyles.note}>Loading rooms…</p>
              ) : rooms.length === 0 ? (
                <p className={pageStyles.note}>No rooms yet. Start one and invite everyone.</p>
              ) : (
                <>
                  <ul className={styles.rooms} role="list">
                    {rooms.map((r) => (
                      <li key={r.id} className={styles.room} data-phase={r.phase}>
                        <div className={styles.roomText}>
                          <h3 className={styles.roomName}>{r.name}</h3>
                          <p className={styles.badge} data-phase={r.phase}>
                            {PHASE[r.phase]}
                          </p>
                          <p className={styles.roomMeta}>
                            Hosted by {r.hostName}. {r.players.length === 1 ? "1 player" : `${String(r.players.length)} players`}: {r.players.join(", ")}.
                          </p>
                        </div>
                        {r.phase === "playing" ? (
                          <a className={`${styles.go} ${styles.watch}`} {...linkTo(roomPath(r.id))} aria-label={`Watch ${r.name}, hosted by ${r.hostName}`}>
                            <Icon name="ear" />
                            Watch
                          </a>
                        ) : (
                          <button
                            type="button"
                            className={styles.go}
                            aria-label={`Join ${r.name}, hosted by ${r.hostName}`}
                            onClick={() => {
                              void joinAndOpen(r.id).then(setJoinError);
                            }}
                          >
                            <Icon name="plus" />
                            Join
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {joinError && (
                    <p role="alert" className={styles.error}>
                      {joinError}
                    </p>
                  )}
                </>
              )}
            </Panel>
          </div>
        )}
      </div>
    </Page>
  );
}
