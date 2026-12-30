import { render } from "@testing-library/react";
import { useEffect } from "react";
import { useAnnouncement } from "../announcer";

/** What screen readers are told from now on, oldest first. */
export function announcements(): string[] {
  const said: string[] = [];
  let listening = false; // what's there at first is left over from the test before
  function Listener() {
    const message = useAnnouncement();
    useEffect(() => {
      if (message && listening) said.push(message);
      listening = true;
    }, [message]);
    return null;
  }
  render(<Listener />);
  return said;
}
