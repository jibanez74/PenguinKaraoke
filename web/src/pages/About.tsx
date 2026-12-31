import { HowToPlay } from "../components/HowToPlay";
import { InstallPanel } from "../components/InstallPanel";
import { Page, Panel } from "../components/Page";
import pageStyles from "../components/Page.module.css";
import { linkTo } from "../router";
import { SIGN_IN } from "../site";
import styles from "./About.module.css";

const TIERS = [
  { points: 1, label: "In countless songs", examples: ["love", "corazón", "saudade"], langs: ["en", "es", "pt"] },
  { points: 2, label: "Takes a moment", examples: ["coffee", "tequila", "cachaça"], langs: ["en", "es", "pt"] },
  { points: 3, label: "Good luck", examples: ["calculator", "paraguas", "geladeira"], langs: ["en", "es", "pt"] },
] as const;

export function About() {
  return (
    <Page
      title="About · Sing the word"
      heading="About the game"
      intro="A party game in the spirit of Grab the Mic, for game nights at home. It runs on your own server, and only people on your tailnet can play."
    >
      <div className={pageStyles.grid}>
        <div className={pageStyles.panel}>
          <HowToPlay mode="rooms" title="Playing in rooms" />
        </div>
        <div className={pageStyles.panel}>
          <HowToPlay mode="local" title="Playing on one phone" />
        </div>
      </div>

      <Panel title="Words and points" icon="cards">
        <p>The harder a word is to find in a song, the more it's worth.</p>
        <ul className={styles.tiers} role="list">
          {TIERS.map((t) => (
            <li key={t.points} className={styles.tier}>
              <span className={styles.points}>
                <b>{t.points}</b> {t.points === 1 ? "point" : "points"}
              </span>
              <span className={styles.tierLabel}>{t.label}</span>
              <span className={styles.examples}>
                {t.examples.map((w, i) => (
                  <span key={w} lang={t.langs[i]} className={styles.example}>
                    {w}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
        <p className={pageStyles.note}>About half the cards are worth 1 point, a third 2 points and the rest 3. No word comes up twice until the deck runs out, and you get one free new word per turn if you're stuck.</p>
      </Panel>

      <div className={pageStyles.grid}>
        <Panel title="The judge" icon="judge">
          <p>An AI judge listens to your recording and names the song. It says its verdict out loud in an AI-generated voice, in English, Spanish or Portuguese, and it's harsh: expect a roast even when you win. You earn the points only if:</p>
          <ul className={styles.list}>
            <li>You sang at least one full line. Off-key is fine, but speaking isn't singing.</li>
            <li>The line has the exact word on the card. Plurals and other forms don't count.</li>
            <li>It's a real song that the judge knows.</li>
            <li>You got the lyrics right.</li>
          </ul>
          <p>Who has the last word:</p>
          <ul className={styles.list}>
            <li>In rooms, the judge's word is final.</li>
            <li>On one phone, you can overrule it.</li>
            <li>With no judge set up, players decide. In rooms the host has a minute, then the turn counts as a miss.</li>
          </ul>
        </Panel>

        <Panel title="The host's rules" icon="sliders">
          <p>Whoever creates a room is the host, and picks:</p>
          <ul className={styles.list}>
            <li>Word decks: English, Español, Português, or a mix. Each player can also pick their own.</li>
            <li>Time per card, from 30 seconds to 2 minutes.</li>
            <li>The target score, or no limit.</li>
            <li>The judge's language.</li>
          </ul>
          <p className={pageStyles.note}>Up to 12 players. A room locks when the game starts and opens again when it ends.</p>
        </Panel>
      </div>

      <div className={pageStyles.grid}>
        <Panel title="Signing in" icon="players">
          <p>There are no accounts or passwords. {SIGN_IN}, and it knows who you are.</p>
          <p>
            Not on Tailscale? The{" "}
            <a className={pageStyles.link} {...linkTo("/local")}>
              one-phone game
            </a>{" "}
            works without signing in.
          </p>
        </Panel>
        <InstallPanel className={pageStyles.panel} titleClassName={pageStyles.h2} />
      </div>
    </Page>
  );
}
