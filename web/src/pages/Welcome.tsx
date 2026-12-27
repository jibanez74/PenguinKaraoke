import { Icon, type IconName } from "../components/Icon";
import { InstallPanel } from "../components/InstallPanel";
import { Page } from "../components/Page";
import pageStyles from "../components/Page.module.css";
import { linkTo } from "../router";
import { SITE_TITLE } from "../site";
import styles from "./Welcome.module.css";

const STEPS: readonly { icon: IconName; title: string; text: string }[] = [
  { icon: "cards", title: "Draw a card", text: "A word worth 1, 2 or 3 points, in English, Spanish or Portuguese." },
  { icon: "mic", title: "Sing it", text: "One line of a real song with that word in it, before the buzzer." },
  { icon: "judge", title: "The judge rules", text: "An AI judge listens, names the song and gives the points out loud." },
];

export function Welcome() {
  return (
    <Page title={SITE_TITLE}>
      <section className={styles.hero} aria-labelledby="welcome-title">
        <div className={styles.text}>
          <h1 id="welcome-title" className={styles.title}>
            Sing the word
          </h1>
          <p className={styles.tagline}>Draw a card. Sing a real song with that word in it before the buzzer. First to the target score wins.</p>
          <div className={styles.actions}>
            <a className={styles.primary} {...linkTo("/rooms")}>
              <Icon name="players" />
              Play with friends
            </a>
            <a className={styles.secondary} {...linkTo("/local")}>
              <Icon name="cards" />
              Play on one phone
            </a>
          </div>
          <p className={styles.newHere}>
            New here? <a {...linkTo("/about")}>Read how to play</a>
          </p>
        </div>

        <div className={styles.cards} aria-hidden="true">
          <div className={styles.back}>
            <span>Sing the word</span>
          </div>
          <div className={styles.front}>
            <span className={styles.tags}>
              <span className={styles.lang}>
                <Icon name="globe" size="s" /> Español
              </span>
              <span className={styles.points}>
                <b>2</b> points
              </span>
            </span>
            <span className={styles.word} lang="es">
              guitarra
            </span>
            <span className={styles.clock}>
              <Icon name="timer" size="s" /> 0:45
            </span>
          </div>
        </div>
      </section>

      <section aria-labelledby="steps-title">
        <h2 id="steps-title" className="visually-hidden">
          A turn in three steps
        </h2>
        <ol className={styles.steps} role="list">
          {STEPS.map((s, i) => (
            <li key={s.title} className={`${pageStyles.panel} ${styles.step}`}>
              <span className={styles.number} aria-hidden="true">
                {i + 1}
              </span>
              <h3 className={styles.stepTitle}>
                <Icon name={s.icon} size="s" /> {s.title}
              </h3>
              <p className={styles.stepText}>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <InstallPanel className={pageStyles.panel} titleClassName={pageStyles.h2} />
    </Page>
  );
}
