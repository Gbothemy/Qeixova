const { neon } = require('@neondatabase/serverless');
require('dotenv').config();
async function run() {
  const sql = neon(process.env.DATABASE_URL);

  const levels = [
    { level_number: 0, name: 'Starter', min_qlt: 0,        max_qlt: 500000,    daily_cap_qlt: 10000,  badge_color: '#1AEF22', badge_emoji: '🟢', unlock_features: ['open_missions','daily_missions','streak_rewards'] },
    { level_number: 1, name: 'Bronze',  min_qlt: 500001,   max_qlt: 2000000,   daily_cap_qlt: 30000,  badge_color: '#cd7f32', badge_emoji: '🥉', unlock_features: ['open_missions','verified_missions','withdrawals','referral','leaderboard'] },
    { level_number: 2, name: 'Silver',  min_qlt: 2000001,  max_qlt: 5000000,   daily_cap_qlt: 70000,  badge_color: '#aaaaaa', badge_emoji: '🥈', unlock_features: ['open_missions','verified_missions','withdrawals','referral','leaderboard','premium_missions','faster_withdrawals'] },
    { level_number: 3, name: 'Gold',    min_qlt: 5000001,  max_qlt: 10000000,  daily_cap_qlt: 150000, badge_color: '#F5A623', badge_emoji: '🥇', unlock_features: ['open_missions','verified_missions','withdrawals','referral','leaderboard','premium_missions','faster_withdrawals','business_campaigns','priority_withdrawals'] },
    { level_number: 4, name: 'VIP',     min_qlt: 10000001, max_qlt: null,      daily_cap_qlt: 500000, badge_color: '#c084fc', badge_emoji: '👑', unlock_features: ['open_missions','verified_missions','withdrawals','referral','leaderboard','premium_missions','elite_campaigns','instant_withdrawals','highest_payouts'] },
  ];

  for (const l of levels) {
    await sql`
      INSERT INTO levels (level_number, name, min_qlt, max_qlt, daily_cap_qlt, badge_color, badge_emoji, unlock_features)
      VALUES (${l.level_number}, ${l.name}, ${l.min_qlt}, ${l.max_qlt}, ${l.daily_cap_qlt}, ${l.badge_color}, ${l.badge_emoji}, ${JSON.stringify(l.unlock_features)})
      ON CONFLICT (level_number) DO UPDATE SET
        name = EXCLUDED.name, min_qlt = EXCLUDED.min_qlt, max_qlt = EXCLUDED.max_qlt,
        daily_cap_qlt = EXCLUDED.daily_cap_qlt, badge_color = EXCLUDED.badge_color,
        badge_emoji = EXCLUDED.badge_emoji, unlock_features = EXCLUDED.unlock_features
    `;
  }

  await sql`UPDATE levels SET min_qlt = 9223372036854775807 WHERE level_number < 0 OR level_number > 4`;

  const starterRows = await sql`SELECT id FROM levels WHERE level_number = 0 LIMIT 1`;
  if (!starterRows[0]) throw new Error('Starter level could not be seeded');
  const starterId = Number(starterRows[0].id);
  await sql.unsafe(`ALTER TABLE users ALTER COLUMN level_id SET DEFAULT ${starterId}`);

  const activeLevels = await sql`SELECT id, level_number, min_qlt FROM levels WHERE level_number BETWEEN 0 AND 4 ORDER BY min_qlt DESC`;
  const users = await sql`SELECT id, total_earned_qlt, trust_score FROM users`;
  for (const user of users) {
    const earned = Number(user.total_earned_qlt ?? 0);
    const trust = Number(user.trust_score ?? 100);
    let target = activeLevels[activeLevels.length - 1];
    for (const level of activeLevels) {
      if (earned >= Number(level.min_qlt) && (Number(level.level_number) === 0 || trust >= 40)) {
        target = level;
        break;
      }
    }
    await sql`UPDATE users SET level_id = ${target.id} WHERE id = ${user.id}`;
  }

  const check = await sql`SELECT id, level_number, name FROM levels ORDER BY id`;
  console.log('\nFinal levels:', check);
  process.exit(0);
}
run().catch(e => { console.error(e.message); process.exit(1); });
