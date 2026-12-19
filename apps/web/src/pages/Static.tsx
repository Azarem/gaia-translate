import type { ReactNode } from 'react';
import { Link } from 'react-router';

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-2xl space-y-4 px-4 py-8 text-[15px] leading-relaxed sm:py-12 [&_h2]:mt-6 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_a]:text-brand [&_a]:underline">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      {children}
    </article>
  );
}

export function About() {
  return (
    <Page title="About Gaia Translate">
      <p>
        Gaia Translate is a place where fans curate translations of classic games. Everyone can propose wording for a string, vote on what reads best, and discuss
        choices. When a language set is ready, its maintainers publish it as a pull request to the game&apos;s retranslation project.
      </p>
      <h2>How it works</h2>
      <ul>
        <li>Pick a game and a language, or create your own language.</li>
        <li>Every string has a variant list. You can add one variant per string and language, and change it later.</li>
        <li>The game&apos;s engine codes (windows, pauses, names) are checked automatically so a variant can&apos;t break the game.</li>
        <li>Winners are chosen by votes or by the language&apos;s maintainers, then bundled into a module of the retranslation repository.</li>
      </ul>
      <h2>Games</h2>
      <p>
        Currently <Link to="/g/robotrek">Robotrek</Link> (based on <a href="https://github.com/Azarem/RobotrekRetranslated">RobotrekRetranslated</a>). More Gaia-engine games will follow.
      </p>
      <h2>Community</h2>
      <p>
        Questions or ideas? Join the <a href={import.meta.env.VITE_DISCORD_INVITE_URL ?? '#'}>Discord server</a>.
      </p>
    </Page>
  );
}

export function Privacy() {
  return (
    <Page title="Privacy">
      <p>We collect as little as possible. This page describes what Gaia Translate stores and why.</p>
      <h2>What we store</h2>
      <ul>
        <li>Your e-mail address (for sign-in codes and, if you opt in, a daily digest) and the sign-in providers you link (Google, GitHub, Discord).</li>
        <li>Your profile: display name, handle, bio and the avatar of the account you signed in with.</li>
        <li>Your contributions: variants, votes, comments, reports, and the experience points derived from them.</li>
        <li>If you link Discord or GitHub we copy your Discord id or GitHub login so teams can recognise you.</li>
      </ul>
      <h2>What is public</h2>
      <p>Your display name, handle, avatar, bio, level, and your contributions to public languages are public. Your e-mail address never is.</p>
      <h2>Your rights</h2>
      <ul>
        <li>Download your data and delete your account at any time under Settings.</li>
        <li>Deleting removes your sign-in and profile. Variants you wrote stay in their languages as “Former contributor” because they may have been voted on or published.</li>
      </ul>
      <h2>Third parties</h2>
      <p>Supabase hosts the database and authentication, GitHub Pages hosts this site, Cloudflare Turnstile protects the sign-in form from bots, and Resend sends e-mails. Published bundles are stored in a public GitHub repository and credit contributors who opted in.</p>
      <p>We use only the storage the site needs to work (your sign-in session and unsaved drafts in your browser). No advertising or tracking cookies.</p>
    </Page>
  );
}

export function Terms() {
  return (
    <Page title="Terms of use">
      <ul>
        <li>Be kind. No harassment, hate or spam. Maintainers and administrators may hide content or restrict accounts.</li>
        <li>Only submit text you wrote yourself or that you have the right to contribute. Do not paste copyrighted material from other translations.</li>
        <li>By submitting a variant you license it under the same terms as the retranslation project it may be published to, and agree that it can be edited, selected, published and credited as described on this site.</li>
        <li>This is a fan project. It is not affiliated with the original game publishers. It does not distribute game ROMs or copyrighted game data other than the short text strings needed to translate them.</li>
        <li>The service is provided as is, without warranty.</li>
      </ul>
    </Page>
  );
}
