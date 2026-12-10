import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

interface AutoScheduleEntry {
  enabled: boolean;
  wish_template?: string;
  traits?: string;
  updated_at?: string;
}

interface BirthdayFeatureConfig {
  admin_channel_id?: string;
  notification_channel_id?: string;
  auto_schedule_users?: Record<string, AutoScheduleEntry>;
  [key: string]: unknown;
}

interface BirthdayQueueRow {
  id: string;
  guild_id: string;
  user_id: string;
  ign: string | null;
  target_date: string;
  scratchpad_text: string | null;
  is_approved: boolean;
  is_sent: boolean;
  is_dismissed?: boolean | null;
  admin_alert_sent?: boolean | null;
  created_at?: string;
}

interface ManualAddBody {
  action?: string;
  guild_id?: string;
  user_id?: string;
  ign?: string;
  birth_month?: number | string;
  birth_day?: number | string;
  announcement_time?: string;
  traits?: string;
  draft_message?: string;
  scratchpad_text?: string;
  auto_schedule?: boolean;
}

function getGuildId(req: NextRequest, body?: { guild_id?: string }): string {
  return (
    req.nextUrl.searchParams.get('guild_id') ||
    body?.guild_id ||
    req.cookies.get('enos_guild_id')?.value ||
    process.env.DISCORD_GUILD_ID!
  );
}

const TIMEZONE = process.env.BOT_TIMEZONE || 'Asia/Manila';
const MAX_DAYS_BY_MONTH: Record<number, number> = {
  1: 31, 2: 29, 3: 31, 4: 30, 5: 31, 6: 30,
  7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31,
};

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function getDatePartsInTz(date: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = parts.reduce<Record<string, string>>((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return {
    year: parseInt(map.year, 10),
    month: parseInt(map.month, 10),
    day: parseInt(map.day, 10),
  };
}

function getNextUpcomingTargetDate(monthNum: number, dayNum: number): string {
  const nowParts = getDatePartsInTz(new Date());
  const isBeforeToday =
    monthNum < nowParts.month ||
    (monthNum === nowParts.month && dayNum < nowParts.day);
  const targetYear = isBeforeToday ? nowParts.year + 1 : nowParts.year;
  // Postgres DATE rejects Feb 29 on non-leap years; schedule on Feb 28 in non-leap years
  const effectiveDay =
    monthNum === 2 && dayNum === 29 && !isLeapYear(targetYear) ? 28 : dayNum;
  return `${targetYear}-${String(monthNum).padStart(2, '0')}-${String(effectiveDay).padStart(2, '0')}`;
}

function buildDefaultBirthdayWish(userId: string, ign?: string | null): string {
  const namePart = ign?.trim() ? ` (${ign.trim()})` : '';
  return `🎂 Happy Birthday <@${userId}>${namePart}! Wishing you an awesome day filled with good vibes and great wins! 🎉`;
}

async function getBirthdayFeatureConfig(guildId: string): Promise<{
  enabled: boolean;
  config: BirthdayFeatureConfig;
  autoScheduleUsers: Record<string, AutoScheduleEntry>;
}> {
  const { data } = await supabaseAdmin
    .from('guild_config')
    .select('enabled, config')
    .eq('guild_id', guildId)
    .eq('feature_key', 'birthday')
    .maybeSingle();

  const rawConfig = (data?.config && typeof data.config === 'object' ? data.config : {}) as BirthdayFeatureConfig;
  const rawMap = rawConfig.auto_schedule_users;
  const autoScheduleUsers =
    rawMap && typeof rawMap === 'object' ? rawMap : {};

  return {
    enabled: data?.enabled ?? true,
    config: rawConfig,
    autoScheduleUsers,
  };
}

function getTargetDatesForOffset(daysAhead = 0) {
  const target = new Date(Date.now() + daysAhead * 86400000);
  const options: Intl.DateTimeFormatOptions = {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  const parts = new Intl.DateTimeFormat('en-US', options).formatToParts(target);
  const map = parts.reduce((acc: Record<string, string>, p) => ({ ...acc, [p.type]: p.value }), {});
  return {
    mmDd: `${map.month}-${map.day}`,
    yyyyMmDd: `${map.year}-${map.month}-${map.day}`,
  };
}

// GET /api/social/birthday/queue — Fetch unsent birthday queue items
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const guildId = getGuildId(req);
    const { autoScheduleUsers } = await getBirthdayFeatureConfig(guildId);

    // Auto-sync birthdays for Today (0d), 1d, 2d, 3d into birthday_queue if missing
    for (let offset = 0; offset <= 3; offset++) {
      const { mmDd, yyyyMmDd } = getTargetDatesForOffset(offset);
      const parts = mmDd.split('-');
      const mm = parts[0];
      const dd = parts[1];
      const monthNum = parseInt(mm, 10);
      const dayNum = parseInt(dd, 10);

      const possibleFormats = Array.from(
        new Set([
          `${mm}-${dd}`,
          `${monthNum}-${dayNum}`,
          `${monthNum}-${dd}`,
          `${mm}-${dayNum}`,
          `${mm}/${dd}`,
          `${monthNum}/${dayNum}`,
        ])
      );

      const { data: bdays } = await supabaseAdmin
        .from('member_birthdays')
        .select('user_id, ign, guild_id')
        .eq('guild_id', guildId)
        .in('birth_date', possibleFormats);

      if (bdays && bdays.length > 0) {
        for (const b of bdays) {
          const autoEntry = autoScheduleUsers[b.user_id];
          const isAuto = Boolean(autoEntry?.enabled);
          const autoText = isAuto
            ? (autoEntry?.wish_template?.trim() || buildDefaultBirthdayWish(b.user_id, b.ign))
            : '';

          try {
            await supabaseAdmin
              .from('birthday_queue')
              .insert({
                guild_id: b.guild_id || guildId,
                user_id: b.user_id,
                ign: b.ign || null,
                target_date: yyyyMmDd,
                scratchpad_text: autoText,
                is_approved: isAuto,
                is_sent: false,
                is_dismissed: false,
              });
          } catch {
            // duplicate key or other insert error — safe to ignore
          }
        }
      }
    }

    const { yyyyMmDd: todayDate } = getTargetDatesForOffset(0);

    const { data, error } = await supabaseAdmin
      .from('birthday_queue')
      .select('*')
      .eq('guild_id', guildId)
      .eq('is_sent', false)
      .or('is_dismissed.is.null,is_dismissed.eq.false')
      .gte('target_date', todayDate)
      .order('target_date', { ascending: true });

    if (error) throw new Error(error.message);

    const enriched = ((data || []) as BirthdayQueueRow[]).map((item) => ({
      ...item,
      auto_schedule: Boolean(autoScheduleUsers[item.user_id]?.enabled),
    }));

    return NextResponse.json(enriched, {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// POST /api/social/birthday/queue — Update scratchpad notes and approval status
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = (await req.json()) as ManualAddBody & {
      id?: string;
      rough_notes?: string;
      is_approved?: boolean;
    };
    const { id, scratchpad_text, draft_message, rough_notes, is_approved, action } = body;
    const guildId = getGuildId(req, body);

    if (action === 'manual_add') {
      const cleanUserId = (body.user_id || '').trim();
      if (!/^\d{17,20}$/.test(cleanUserId)) {
        return NextResponse.json(
          { error: 'Please enter a valid 17–20 digit Discord User ID.' },
          { status: 400 }
        );
      }

      const monthNum = Number(body.birth_month);
      const dayNum = Number(body.birth_day);
      const maxDay = MAX_DAYS_BY_MONTH[monthNum];
      if (!Number.isInteger(monthNum) || !maxDay || !Number.isInteger(dayNum) || dayNum < 1 || dayNum > maxDay) {
        return NextResponse.json(
          { error: 'Please choose a valid birthday month and day.' },
          { status: 400 }
        );
      }

      const cleanIgn = (body.ign || '').trim() || null;
      const cleanTraits = (body.traits || '').trim();
      const autoSchedule = body.auto_schedule !== false;
      const mmDd = `${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const nextTargetDate = getNextUpcomingTargetDate(monthNum, dayNum);

      // Ensure guild_settings row exists (FK requirement for member_birthdays) without overwriting config
      const { data: existingSettings } = await supabaseAdmin
        .from('guild_settings')
        .select('guild_id, announcement_time')
        .eq('guild_id', guildId)
        .maybeSingle();

      const requestedTime = (body.announcement_time || '').trim();
      const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(requestedTime) ? requestedTime : null;

      if (!existingSettings) {
        const { error: settingsInsertErr } = await supabaseAdmin
          .from('guild_settings')
          .insert({
            guild_id: guildId,
            ...(validTime ? { announcement_time: validTime } : {}),
          });
        if (settingsInsertErr) throw new Error(settingsInsertErr.message);
      } else if (validTime && validTime !== existingSettings.announcement_time) {
        const { error: settingsUpdateErr } = await supabaseAdmin
          .from('guild_settings')
          .update({
            announcement_time: validTime,
            updated_at: new Date().toISOString(),
          })
          .eq('guild_id', guildId);
        if (settingsUpdateErr) throw new Error(settingsUpdateErr.message);
      }

      // 1. Save/Update recurring MM-DD birthday in member_birthdays
      const { error: memberErr } = await supabaseAdmin
        .from('member_birthdays')
        .upsert(
          {
            guild_id: guildId,
            user_id: cleanUserId,
            ign: cleanIgn,
            birth_date: mmDd,
          },
          { onConflict: 'guild_id,user_id' }
        );

      if (memberErr) throw new Error(memberErr.message);

      // 2. Remove stale unsent queue entries for this user if their birthday date changed
      await supabaseAdmin
        .from('birthday_queue')
        .delete()
        .eq('guild_id', guildId)
        .eq('user_id', cleanUserId)
        .eq('is_sent', false)
        .neq('target_date', nextTargetDate);

      // 3. Prepare birthday message (use user draft, or fallback greeting when auto-scheduling)
      let finalWish = (draft_message || scratchpad_text || '').trim();
      if (!finalWish && autoSchedule) {
        finalWish = buildDefaultBirthdayWish(cleanUserId, cleanIgn);
      }

      // 4. Upsert into birthday_queue for the next upcoming birthday date
      const { error: queueErr } = await supabaseAdmin
        .from('birthday_queue')
        .upsert(
          {
            guild_id: guildId,
            user_id: cleanUserId,
            ign: cleanIgn,
            target_date: nextTargetDate,
            scratchpad_text: finalWish,
            is_approved: autoSchedule,
            is_sent: false,
            is_dismissed: false,
          },
          { onConflict: 'guild_id,user_id,target_date' }
        );

      if (queueErr) throw new Error(queueErr.message);

      // 5. Persist yearly auto-schedule preference inside guild_config (feature_key = 'birthday')
      const { enabled: featureEnabled, config: currentConfig, autoScheduleUsers } =
        await getBirthdayFeatureConfig(guildId);
      const nextAutoUsers: Record<string, AutoScheduleEntry> = { ...autoScheduleUsers };

      if (autoSchedule) {
        nextAutoUsers[cleanUserId] = {
          enabled: true,
          wish_template: finalWish,
          ...(cleanTraits ? { traits: cleanTraits } : {}),
          updated_at: new Date().toISOString(),
        };
      } else {
        delete nextAutoUsers[cleanUserId];
      }

      const { error: cfgErr } = await supabaseAdmin
        .from('guild_config')
        .upsert(
          {
            guild_id: guildId,
            feature_key: 'birthday',
            enabled: featureEnabled,
            config: {
              ...currentConfig,
              auto_schedule_users: nextAutoUsers,
            },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'guild_id,feature_key' }
        );

      if (cfgErr) throw new Error(cfgErr.message);

      return NextResponse.json({
        success: true,
        user_id: cleanUserId,
        mm_dd: mmDd,
        target_date: nextTargetDate,
        auto_schedule: autoSchedule,
      });
    }

    if (!id) {
      return NextResponse.json({ error: 'Missing queue item ID' }, { status: 400 });
    }

    const textToSave = scratchpad_text || draft_message || rough_notes || '';

    if (action === 'send_now') {
      if (!textToSave.trim()) {
        return NextResponse.json({ error: 'Cannot send an empty birthday wish' }, { status: 400 });
      }

      const { data: settings, error: settingsError } = await supabaseAdmin
        .from('guild_settings')
        .select('birthday_channel_id')
        .eq('guild_id', guildId)
        .maybeSingle();

      if (settingsError || !settings?.birthday_channel_id) {
        return NextResponse.json({ error: 'Birthday announcement channel is not configured in settings.' }, { status: 400 });
      }

      if (!process.env.DISCORD_TOKEN) {
        return NextResponse.json({ error: 'Discord Token is missing from dashboard environment configurations.' }, { status: 500 });
      }

      // Send to Discord text channel
      const discordRes = await fetch(`https://discord.com/api/v10/channels/${settings.birthday_channel_id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: textToSave,
        }),
      });

      if (!discordRes.ok) {
        const errDetails = await discordRes.text();
        return NextResponse.json({ error: `Discord API rejected request: ${discordRes.statusText} (${errDetails})` }, { status: 500 });
      }

      // Mark as sent & approved
      const { error: dbError } = await supabaseAdmin
        .from('birthday_queue')
        .update({
          scratchpad_text: textToSave,
          is_approved: true,
          is_sent: true,
          is_dismissed: false,
        })
        .eq('id', id)
        .eq('guild_id', guildId);

      if (dbError) throw new Error(dbError.message);

      return NextResponse.json({ success: true, sent: true });
    }

    if (action === 'delete' || action === 'dismiss') {
      // Mark as dismissed so that auto-sync does not recreate this item for this target_date
      const { error: dbError } = await supabaseAdmin
        .from('birthday_queue')
        .update({
          is_dismissed: true,
          is_approved: false,
        })
        .eq('id', id)
        .eq('guild_id', guildId);

      if (dbError) throw new Error(dbError.message);

      return NextResponse.json({ success: true, deleted: true, dismissed: true });
    }

    if (action === 'send_admin_alert') {
      const { data: item } = await supabaseAdmin
        .from('birthday_queue')
        .select('*')
        .eq('id', id)
        .eq('guild_id', guildId)
        .maybeSingle();

      if (!item) return NextResponse.json({ error: 'Queue item not found' }, { status: 404 });

      const { data: settings } = await supabaseAdmin
        .from('guild_settings')
        .select('log_channel_id, birthday_channel_id')
        .eq('guild_id', guildId)
        .maybeSingle();

      const { data: gConfig } = await supabaseAdmin
        .from('guild_config')
        .select('config')
        .eq('guild_id', guildId)
        .eq('feature_key', 'birthday')
        .maybeSingle();

      const adminChanId = gConfig?.config?.admin_channel_id
        || gConfig?.config?.notification_channel_id
        || settings?.log_channel_id
        || settings?.birthday_channel_id;

      if (!adminChanId) {
        return NextResponse.json({ error: 'No admin or log channel configured' }, { status: 400 });
      }

      if (!process.env.DISCORD_TOKEN) {
        return NextResponse.json({ error: 'Missing DISCORD_TOKEN configuration' }, { status: 500 });
      }

      const isItemApproved = item.is_approved;
      const hasNotes = Boolean(item.scratchpad_text?.trim());
      const statusStr = isItemApproved
        ? '✅ **Approved & Scheduled** (Ready to release on birthday)'
        : hasNotes
        ? '📝 **Draft Ready** (Needs final approval on Dashboard)'
        : '⚠️ **Needs Review** (Visit Dashboard to customize greeting)';

      const discordRes = await fetch(`https://discord.com/api/v10/channels/${adminChanId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          embeds: [{
            title: '🎂 Upcoming Birthday Reminder',
            description: `🎉 **Upcoming (${item.target_date})** for <@${item.user_id}>!\n\n` +
              `• **Status**: ${statusStr}\n` +
              (item.ign ? `• **IGN**: \`${item.ign}\`\n` : '') +
              (hasNotes ? `• **Greeting Preview**:\n> *${item.scratchpad_text.slice(0, 150)}${item.scratchpad_text.length > 150 ? '...' : ''}*\n\n` : '\n') +
              `Manage and authorize greetings on the **ENOS Dashboard** under Social ➜ Birthday Queue.`,
            color: isItemApproved ? 0x10B981 : 0xF43F5E,
            timestamp: new Date().toISOString(),
          }],
        }),
      });

      if (!discordRes.ok) {
        const errText = await discordRes.text();
        return NextResponse.json({ error: `Discord API error: ${errText}` }, { status: 500 });
      }

      try {
        await supabaseAdmin
          .from('birthday_queue')
          .update({ admin_alert_sent: true })
          .eq('id', id);
      } catch (updateErr) {
        console.warn('Failed to update admin_alert_sent:', updateErr);
      }

      return NextResponse.json({ success: true, alert_sent: true });
    }

    let isApproved = typeof is_approved === 'boolean' ? is_approved : false;
    if (action === 'approve') {
      isApproved = true;
    }

    const { data: updatedRow, error } = await supabaseAdmin
      .from('birthday_queue')
      .update({
        scratchpad_text: textToSave,
        is_approved: isApproved,
      })
      .eq('id', id)
      .eq('guild_id', guildId) // Enforce guild isolation
      .select('user_id')
      .maybeSingle();

    if (error) throw new Error(error.message);

    // Keep yearly auto-schedule wish template in sync when edited & approved
    if (isApproved && updatedRow?.user_id && textToSave.trim()) {
      const { enabled: featureEnabled, config: currentConfig, autoScheduleUsers } =
        await getBirthdayFeatureConfig(guildId);
      if (autoScheduleUsers[updatedRow.user_id]?.enabled) {
        await supabaseAdmin
          .from('guild_config')
          .upsert(
            {
              guild_id: guildId,
              feature_key: 'birthday',
              enabled: featureEnabled,
              config: {
                ...currentConfig,
                auto_schedule_users: {
                  ...autoScheduleUsers,
                  [updatedRow.user_id]: {
                    ...autoScheduleUsers[updatedRow.user_id],
                    wish_template: textToSave.trim(),
                    updated_at: new Date().toISOString(),
                  },
                },
              },
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'guild_id,feature_key' }
          );
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
