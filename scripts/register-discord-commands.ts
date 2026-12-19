/**
 * Registers the slash commands of the Gaia Translate Discord application (idempotent: PUT replaces the full set).
 *
 *   node scripts/register-discord-commands.ts <application-id> <bot-token> [guild-id]
 *
 * With a guild id the commands appear immediately in that server (handy for testing); without one they are global
 * and can take up to an hour to propagate.
 */

const STRING = 3;

const languageOption = { type: STRING, name: 'language', description: 'Language code, e.g. es', required: false, autocomplete: true };
const gameOption = { type: STRING, name: 'game', description: 'Game (defaults to Robotrek)', required: false, choices: [{ name: 'Robotrek', value: 'robotrek' }] };

export const commands = [
  { name: 'progress', description: 'How far along are the community translations?', options: [languageOption, gameOption] },
  {
    name: 'leaderboard',
    description: 'Top contributors',
    options: [
      languageOption,
      { type: STRING, name: 'period', description: 'Time range', required: false, choices: [{ name: 'All time', value: 'all' }, { name: 'This week', value: 'week' }] },
    ],
  },
  { name: 'translate', description: 'Link to the translation site', options: [gameOption] },
];

async function main() {
  const [applicationId, token, guildId] = process.argv.slice(2);
  if (!applicationId || !token) {
    console.error('Usage: node scripts/register-discord-commands.ts <application-id> <bot-token> [guild-id]');
    process.exit(1);
  }
  const base = `https://discord.com/api/v10/applications/${applicationId}`;
  const url = guildId ? `${base}/guilds/${guildId}/commands` : `${base}/commands`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) {
    console.error(`Discord responded ${res.status}: ${await res.text()}`);
    process.exit(1);
  }
  const registered = (await res.json()) as { name: string }[];
  console.log(`Registered ${registered.length} commands (${guildId ? `guild ${guildId}` : 'global'}): ${registered.map((c) => `/${c.name}`).join(', ')}`);
}

if (process.argv[1]?.includes('register-discord-commands')) await main();
