import { sql } from "@/lib/db";
import { canonicalizeInterests, interestMatches } from "@/lib/interestTaxonomy";
import { ensureContributorNotificationsTable } from "@/lib/contributorNotifications";
import { sendOneSignalPushToExternalIds } from "@/lib/oneSignalPush";
import { sendContributorPushFallback } from "@/lib/webPush";

export async function notifyInterestMatchedUsersAboutMission(taskId: number) {
  const tasks = await sql`
    SELECT id, title, reward, COALESCE(target_interests, '{}') AS target_interests
    FROM tasks
    WHERE id = ${taskId}
      AND is_active = TRUE
      AND COALESCE(task_status, 'active') = 'active'
      AND COALESCE(campaign_status, task_status, 'active') IN ('active', 'live')
    LIMIT 1
  `;
  const task = tasks[0];
  const targets = canonicalizeInterests(task?.target_interests);
  if (!task || !targets.length) return { matched: 0, onesignalAccepted: false };

  const users = await sql`
    SELECT id, COALESCE(interests, '{}') AS interests
    FROM users
    WHERE COALESCE(email_verified, FALSE) = TRUE
  `;
  const matchedIds = users
    .filter((user) => interestMatches(targets, canonicalizeInterests(user.interests)))
    .map((user) => Number(user.id))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!matchedIds.length) return { matched: 0, onesignalAccepted: false };

  const title = `Mission matches your interests: ${String(task.title)}`;
  const body = `A new mission is available for ${Number(task.reward || 0).toLocaleString()} QLT.`;
  const url = `/tasks?mission=${Number(task.id)}`;
  const dedupeKey = `mission-match:${Number(task.id)}`;
  await ensureContributorNotificationsTable();
  const insertedNotifications = await sql`
    INSERT INTO contributor_notifications (user_id, type, title, message, href, metadata, dedupe_key)
    SELECT matched_user_id, 'task_available', ${title}, ${body}, ${url},
      ${JSON.stringify({ taskId: Number(task.id), interests: targets })}::jsonb, ${dedupeKey}
    FROM unnest(${matchedIds}::int[]) AS matched(matched_user_id)
    ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING user_id
  `;
  const freshRecipientIds = insertedNotifications
    .map((row) => Number(row.user_id))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!freshRecipientIds.length) return { matched: matchedIds.length, newlyNotified: 0, onesignalAccepted: false };

  const onesignalAccepted = await sendOneSignalPushToExternalIds(
    freshRecipientIds.map((id) => `qeixova:contributor:${id}`),
    { title, body, url, tag: `mission-match-${Number(task.id)}`, kind: "task_available" },
  );

  if (!onesignalAccepted) {
    for (let index = 0; index < freshRecipientIds.length; index += 50) {
      await Promise.allSettled(freshRecipientIds.slice(index, index + 50).map((userId) => sendContributorPushFallback(userId, {
        title, body, url, tag: `mission-match-${Number(task.id)}`, kind: "task_available",
      })));
    }
  }

  console.info("Interest-matched mission notifications processed", { taskId: Number(task.id), matched: matchedIds.length, newlyNotified: freshRecipientIds.length, onesignalAccepted });
  return { matched: matchedIds.length, newlyNotified: freshRecipientIds.length, onesignalAccepted };
}
