import { useState } from "react";
import { announce } from "../announcer";
import { Button } from "../components/Button";
import pageStyles from "../components/Page.module.css";
import { errorText } from "../format";
import { ApiError, endGame } from "./api";
import styles from "./Room.module.css";

interface Props {
  roomId: string;
  /** The host has gone offline, so any player may end the game. */
  hostGone: boolean;
  onError: (message: string) => void;
}

export function EndGame({ roomId, hostGone, onError }: Props) {
  const [asking, setAsking] = useState(false);
  const [ending, setEnding] = useState(false);
  return (
    <div className={styles.row}>
      {hostGone && <p className={pageStyles.note}>The host is offline, so any player can end the game. Whoever does becomes the host.</p>}
      {asking && <p className={pageStyles.note}>End the game for everyone? The current scores become final.</p>}
      {/* The same button cancels, so it keeps focus and a double tap can't end the game. */}
      <Button
        variant="ghost"
        icon={asking ? "undo" : "cross"}
        onClick={() => {
          if (!asking) announce("End the game for everyone? The current scores become final.");
          setAsking(!asking);
        }}
      >
        {asking ? "Keep playing" : "End game"}
      </Button>
      {asking && (
        <Button
          icon="check"
          disabled={ending}
          onClick={() => {
            setEnding(true);
            endGame(roomId).catch((e: unknown) => {
              setEnding(false);
              if (e instanceof ApiError && e.status === 409) return; // someone else just ended it
              onError(errorText(e, "Couldn't end the game"));
            });
          }}
        >
          End it for everyone
        </Button>
      )}
    </div>
  );
}
