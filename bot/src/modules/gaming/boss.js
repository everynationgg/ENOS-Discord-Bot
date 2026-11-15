const { supabase, logBotEvent, clearFeatureConfigCache } = require('../../lib/supabase');
const logger = require('../../lib/logger');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const activeBossUsers = new Set();

/**
 * Gets the current ISO week identifier string (e.g. "2026-W32").
 * Uses GMT+8 (Asia/Manila) timezone offset so midnight Monday resets trigger for the correct week.
 * @returns {string}
 */
function getWeekIdentifier(date = new Date()) {
  const tzOffsetMs = 8 * 60 * 60 * 1000;
  const targetDate = new Date(date.getTime() + tzOffsetMs);
  const d = new Date(Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Returns default boss data when no custom boss is specified.
 * @returns {Promise<{ bossName: string, bossTitle: string, lore: string }>}
 */
async function generateGlitchBossLore() {
  return {
    bossName: 'ERROR-MOD: Corrupted Anomaly',
    bossTitle: 'System Threat',
    lore: 'A space-time realm rift merged game data with ENOS core protocols. An entity has manifested in the server! Coordinate your triad skills to neutralize!',
  };
}

/**
 * Curated archive of tested historical weekly bosses.
 * Used as automatic fallback rotation when no new boss is staged by an admin.
 */
const FALLBACK_BOSS_POOL = [
  {
    bossName: 'ERROR-MOD: Corrupted Astravor',
    bossTitle: 'System Threat (Palworld)',
    gameName: 'Palworld',
    maxHp: 150000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1784973953028_1wmgk.png',
    customBgUrl: null,
    lore: 'A space-time realm rift merged Palworld data with ENOS core protocols. Astravor has manifested in the server! Coordinate your triad skills to neutralize!',
  },
  {
    bossName: 'Emily Rose',
    bossTitle: 'Legion Possessed',
    gameName: 'Gaming Realm',
    maxHp: 150000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1785585649660_wi851.jpg',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1785585658211_uiwve.jpg',
    lore: 'Every failed investigation strengthened the curse. Emily Rose now carries the souls of countless restless spirits, haunting all who dare confront her.',
  },
  {
    bossName: 'ERROR-MOD: Corrupted Bangus',
    bossTitle: 'Leviathan (Subnautica)',
    gameName: 'Subnautica',
    maxHp: 200000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1786207037688_4ox66.jpg',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1786207020223_ozhth.jpg',
    lore: 'Leviathan: Bangus was once an ordinary milkfish... until it consumed an abandoned Alterra reactor core. It now patrols the abyss, convinced every diver is trying to steal its seaweed. Harpoons bounce off its scales, submarines disappear without a trace, and somehow... it still tastes like bangus.',
  },
  {
    bossName: 'The Reaper',
    bossTitle: 'Extraction Failed (R.E.P.O)',
    gameName: 'R.E.P.O',
    maxHp: 200000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1786766310176_y302j.jpg',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1786766318686_q395g.jpg',
    lore: 'The extraction was supposed to be routine. The valuables were secured, the team was ready to leave—but something followed them back. Now the halls are silent, the cargo is scattered, and the Reaper waits among the ruins. Survival is no longer the objective. Extraction is.',
  },
  {
    bossName: 'Violette',
    bossTitle: 'Fractsidus Overseer (Wuthering Waves)',
    gameName: 'Wuthering Waves',
    maxHp: 180000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1787489188733_6so1j.jpg',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1787489204040_04nx5.jpg',
    lore: 'One of the Fractsidus Overseers, Scar is a harbinger of chaos who seeks to tear down the laws and order that bind the world. His blazing inferno leaves destruction in its wake, and beneath his charismatic cruelty lies an unwavering conviction that the old order deserves to burn. When the battle reaches its second phase, the mask of the man gives way to the monstrous Black Goat, unleashing the full fury of the chaos he embodies.\n\nThe boss officially drops Unending Destruction, and the weekly challenge is located in Qichi Village.',
  },
  {
    bossName: 'Darth Nepp',
    bossTitle: 'Domain Expansion: Blackness',
    gameName: 'Gaming Realm',
    maxHp: 175000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1788107149400_hzlhm.jpg',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1788106478424_eqagu.jpg',
    lore: "Once a frightened child rejected by everyone around him, Darth Nepp's power awakened through rage and grief. Abandoned when he needed help most, he stopped seeking acceptance and embraced destruction instead. Now, within his Domain of Blackness, he seeks to erase the world that created him.",
  },
  {
    bossName: 'Fatrobi',
    bossTitle: 'Arbiter of Fat',
    gameName: 'Gaming Realm',
    maxHp: 200000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1788661757465_842hz.jpg',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1788661772996_phq6p.jpg',
    lore: 'Fatrobi, the Arbiter of Fat, stands as a grotesque judge of indulgence. He believes excess is the truest form of power, growing stronger with every feast while condemning those who dare deny their hunger. His gluttonous reign leaves nothing untouched.',
  },
  {
    bossName: 'Snowball',
    bossTitle: 'Arbiter of Fat',
    gameName: 'Gaming Realm',
    maxHp: 200000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/boss_calcifer_nobg_1789920952905.png',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1788661772996_phq6p.jpg',
    lore: 'Fatrobi, the Arbiter of Fat, stands as a grotesque judge of indulgence. He believes excess is the truest form of power, growing stronger with every feast while condemning those who dare deny their hunger. His gluttonous reign leaves nothing untouched.',
  },
  {
    bossName: 'Queen Zyapra',
    bossTitle: 'The Voice of Forbidden Magic',
    gameName: 'Gaming Realm',
    maxHp: 160000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1790493419009_5b1vd.png',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1790493425812_nb8vs.png',
    lore: 'Born where spoken words awaken forbidden magic, Zyapra commands spells through voice alone. Every incantation bends the world to her rhythm, and those who enter her domain become part of the final performance.',
  },
  {
    bossName: 'Ethandyr',
    bossTitle: 'The Boop of All Nation',
    gameName: 'Gaming Realm',
    maxHp: 185000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1791131410730_fweo1.png',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1791131311576_j3rbx.png',
    lore: 'A celestial beast who abandoned judgment for indulgence. Ethandyr grows stronger with every feast, believing hunger is weakness and excess is power.\nHe now guards the shattered Celestial Gate, waiting for those foolish enough to become his next meal.',
  },
  {
    bossName: 'Blocklord',
    bossTitle: 'Cube Sovereign (ROBLOX)',
    gameName: 'ROBLOX',
    maxHp: 200000,
    customImageUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1791737990411_7cvzy.png',
    customBgUrl: 'https://yestpyqfrhgavaxrkhcx.supabase.co/storage/v1/object/public/enos-uploads/img_1791737980212_n3b60.png',
    lore: 'A sovereign forged from the fragments of a thousand forgotten worlds. Blocklord commands the floating realms, bending cubes, platforms, and reality itself to his will. Every shattered block feeds his dominion, and every fallen challenger becomes another piece of his endless kingdom.\nHe awaits beneath the fractured sky, guarding the gateway between worlds. Those who challenge the Cube Sovereign may discover that the game was never theirs to control.',
  },
];

/**
 * Selects a boss from FALLBACK_BOSS_POOL using least-recently-fought rotation.
 * Excludes bosses fought in recent weeks so repeats are avoided.
 * @param {string} guildId
 * @returns {Promise<object>}
 */
async function selectRotatedFallbackBoss(guildId) {
  try {
    const { data: pastSeasons } = await supabase
      .from('boss_seasons')
      .select('boss_name, week_identifier, created_at')
      .eq('guild_id', guildId)
      .eq('is_overkill', false)
      .order('created_at', { ascending: false })
      .limit(25);

    const recentBossNames = (pastSeasons || []).map((s) => s.boss_name.toLowerCase().trim());

    // Candidates: pool bosses not in the most recent 4 weeks
    const topRecent = recentBossNames.slice(0, 4);
    let eligible = FALLBACK_BOSS_POOL.filter((b) => !topRecent.includes(b.bossName.toLowerCase().trim()));

    if (eligible.length === 0) {
      // Exclude at least the immediate previous week's boss
      const prevBoss = recentBossNames[0];
      eligible = FALLBACK_BOSS_POOL.filter((b) => !prevBoss || b.bossName.toLowerCase().trim() !== prevBoss);
    }

    if (eligible.length === 0) {
      eligible = FALLBACK_BOSS_POOL;
    }

    // Rank candidates by least recently fought (longest time ago)
    eligible.sort((a, b) => {
      const idxA = recentBossNames.indexOf(a.bossName.toLowerCase().trim());
      const idxB = recentBossNames.indexOf(b.bossName.toLowerCase().trim());
      const rankA = idxA === -1 ? 999 : idxA;
      const rankB = idxB === -1 ? 999 : idxB;
      return rankB - rankA;
    });

    const chosen = eligible[0];
    logger.info(`[BOSS ROTATION] Selected rotated fallback boss '${chosen.bossName}' (least recently fought).`);
    return chosen;
  } catch (err) {
    logger.error('[BOSS ROTATION] Failed to select rotated boss, falling back to index 0:', err.message);
    return FALLBACK_BOSS_POOL[0];
  }
}

/**
 * Gets or initializes the active Weekly Boss for a guild.
 * @param {string} guildId
 * @returns {Promise<any>}
 */
async function getOrCreateActiveBoss(guildId) {
  const currentWeek = getWeekIdentifier();

  // Fetch active non-defeated or overkill boss for current week
  const { data: activeBoss } = await supabase
    .from('boss_seasons')
    .select('*')
    .eq('guild_id', guildId)
    .eq('week_identifier', currentWeek)
    .order('is_overkill', { ascending: false })
    .limit(1)
    .maybeSingle();

  // Check if Guild Admin pre-staged next week's boss config in guild_config
  const { data: featureRow } = await supabase
    .from('guild_config')
    .select('config')
    .eq('guild_id', guildId)
    .eq('feature_key', 'weekly_boss')
    .maybeSingle();

  const stagedConfig = featureRow?.config?.staged_boss_config;

  if (activeBoss) {
    // If a staged boss is waiting and hasn't been deployed yet to this season (never overwrite active overkill or defeated bosses)
    const sName = stagedConfig?.override_name || stagedConfig?.boss_name;
    if (sName && !activeBoss.is_overkill && !activeBoss.is_defeated && activeBoss.boss_name !== sName && (stagedConfig.enabled || stagedConfig.enabled === undefined)) {
      logger.info(`[BOSS] Detected pending staged boss '${sName}' for existing season ${currentWeek}. Promoting...`);
      const sTitle = stagedConfig.boss_title || activeBoss.boss_title;
      const sLore = stagedConfig.lore || activeBoss.lore;
      const sHp = Number(stagedConfig.max_hp || stagedConfig.override_hp || activeBoss.max_hp);
      const sImg = stagedConfig.custom_image_url || null;
      const sBg = stagedConfig.custom_bg_url || null;

      const existingDamage = Math.max(0, Number(activeBoss.max_hp) - Number(activeBoss.current_hp));
      const targetCurrentHp = Math.max(1, sHp - existingDamage);

      const { data: updatedBoss } = await supabase
        .from('boss_seasons')
        .update({
          boss_name: sName,
          boss_title: sTitle,
          lore: sLore,
          max_hp: sHp,
          current_hp: targetCurrentHp,
          custom_image_url: sImg,
          custom_bg_url: sBg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', activeBoss.id)
        .select()
        .single();

      // Promote into active config and clear staged_boss_config
      const updatedConfig = { ...(featureRow?.config || {}) };
      if (stagedConfig.game_name) updatedConfig.game_name = stagedConfig.game_name;
      if (sName) {
        updatedConfig.override_name = sName;
        updatedConfig.boss_name = sName;
      }
      if (sTitle) updatedConfig.boss_title = sTitle;
      if (sLore) updatedConfig.lore = sLore;
      if (sHp) updatedConfig.override_hp = sHp;
      updatedConfig.custom_image_url = sImg;
      updatedConfig.custom_bg_url = sBg;
      if (stagedConfig.victory_image_url) updatedConfig.victory_image_url = stagedConfig.victory_image_url;
      if (stagedConfig.loss_image_url) updatedConfig.loss_image_url = stagedConfig.loss_image_url;
      if (stagedConfig.mom_image_url) updatedConfig.mom_image_url = stagedConfig.mom_image_url;
      if (stagedConfig.dad_image_url) updatedConfig.dad_image_url = stagedConfig.dad_image_url;
      if (stagedConfig.kid_image_url) updatedConfig.kid_image_url = stagedConfig.kid_image_url;
      delete updatedConfig.staged_boss_config;

      await supabase.from('guild_config').update({
        config: updatedConfig,
        updated_at: new Date().toISOString(),
      }).eq('guild_id', guildId).eq('feature_key', 'weekly_boss');
      clearFeatureConfigCache(guildId, 'weekly_boss');

      return updatedBoss || activeBoss;
    }

    // Auto-sync live configured boss overrides from guild_config to active season
    const liveName = featureRow?.config?.override_name || featureRow?.config?.boss_name;
    const isGeneric = activeBoss.boss_name === 'Corrupted Anomaly' || activeBoss.boss_name.startsWith('ERROR-MOD');
    const liveMatchesActive = Boolean(liveName && activeBoss.boss_name === liveName);
    if (!activeBoss.is_overkill && !activeBoss.is_defeated && (
      (liveName && activeBoss.boss_name !== liveName) ||
      (isGeneric && liveName) ||
      (liveMatchesActive && featureRow?.config?.custom_image_url && activeBoss.custom_image_url !== featureRow.config.custom_image_url) ||
      (featureRow?.config?.lore && activeBoss.lore !== featureRow.config.lore && isGeneric)
    )) {
      const liveTitle = featureRow?.config?.boss_title || (featureRow?.config?.game_name ? `System Threat (${featureRow.config.game_name})` : activeBoss.boss_title);
      const liveLore = featureRow?.config?.lore || activeBoss.lore;
      const liveHp = Number(featureRow?.config?.override_hp || featureRow?.config?.max_hp || activeBoss.max_hp);
      const liveImg = liveMatchesActive ? (featureRow?.config?.custom_image_url || activeBoss.custom_image_url) : activeBoss.custom_image_url;
      const liveBg = liveMatchesActive ? (featureRow?.config?.custom_bg_url || activeBoss.custom_bg_url) : activeBoss.custom_bg_url;

      const existingDamage = Math.max(0, Number(activeBoss.max_hp) - Number(activeBoss.current_hp));
      const targetCurrentHp = Math.max(1, liveHp - existingDamage);

      logger.info(`[BOSS] Auto-syncing live configured boss '${liveName}' to active season ${currentWeek}`);
      const { data: updatedBoss } = await supabase
        .from('boss_seasons')
        .update({
          boss_name: liveName || activeBoss.boss_name,
          boss_title: liveTitle,
          lore: liveLore,
          max_hp: liveHp,
          current_hp: targetCurrentHp,
          custom_image_url: liveImg,
          custom_bg_url: liveBg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', activeBoss.id)
        .select()
        .single();

      return updatedBoss || activeBoss;
    }

    return activeBoss;
  }

  // Calculate HP using Rolling Average of past 3 weeks active participants + 20% Busyness Buffer
  const pastWeeks = [];
  for (let i = 1; i <= 3; i++) {
    const prevDate = new Date();
    prevDate.setDate(prevDate.getDate() - (7 * i));
    pastWeeks.push(getWeekIdentifier(prevDate));
  }

  const { data: pastParticipants } = await supabase
    .from('boss_player_states')
    .select('user_id, week_identifier')
    .eq('guild_id', guildId)
    .in('week_identifier', pastWeeks);

  const participantCountsPerWeek = {};
  (pastParticipants || []).forEach(p => {
    participantCountsPerWeek[p.week_identifier] = (participantCountsPerWeek[p.week_identifier] || 0) + 1;
  });

  const countValues = Object.values(participantCountsPerWeek);
  const avgParticipants = countValues.length > 0
    ? countValues.reduce((a, b) => a + b, 0) / countValues.length
    : 5; // Default 5 expected players for first week

  const targetPlayers = Math.max(1, Math.ceil(avgParticipants * 0.80)); // 20% Churn Allowance

  // Scaling Math
  let bossHp = 150000 + (targetPlayers * 35000);
  if (targetPlayers < 5) {
    bossHp = 50000 + (targetPlayers * 35000);
  }

  // ─── Adaptive Difficulty: Check previous concluded boss season ──────────────
  try {
    const { data: lastSeasons } = await supabase
      .from('boss_seasons')
      .select('is_defeated, is_overkill, current_hp, max_hp, week_identifier')
      .eq('guild_id', guildId)
      .eq('is_concluded', true)
      .neq('week_identifier', currentWeek)
      .order('created_at', { ascending: false })
      .limit(2);

    // If any record from the previous week was defeated OR was an overkill session, the boss was defeated
    const wasPreviousWeekDefeated =
      lastSeasons &&
      lastSeasons.length > 0 &&
      lastSeasons.some((s) => s.is_defeated || s.is_overkill || Number(s.current_hp) <= 0);

    if (lastSeasons && lastSeasons.length > 0 && !wasPreviousWeekDefeated) {
      const scaledHp = Math.round(bossHp * 0.75);
      logger.info(
        `[BOSS SPAWN] Adaptive HP applied: Previous week (${lastSeasons[0].week_identifier}) was not defeated (${lastSeasons[0].current_hp}/${lastSeasons[0].max_hp} HP left). Reducing HP by 25% from ${bossHp.toLocaleString()} to ${scaledHp.toLocaleString()}.`
      );
      bossHp = scaledHp;
    }
  } catch (scaleErr) {
    logger.warn('[BOSS SPAWN] Adaptive HP check failed, using standard scaling:', scaleErr.message);
  }

  let finalBossName;
  let finalBossTitle;
  let finalLore;
  let finalMaxHp;
  let finalCustomImageUrl;
  let finalBgUrl;

  const sName = stagedConfig?.override_name || stagedConfig?.boss_name;
  if (sName && (stagedConfig.enabled || stagedConfig.enabled === undefined)) {
    // ─── Case A: Admin pre-staged a boss in Dashboard ──────────────────────────
    finalBossName = sName;
    finalBossTitle = stagedConfig.boss_title || `System Threat (${stagedConfig.game_name || 'Gaming Realm'})`;
    finalLore = stagedConfig.lore || (await generateGlitchBossLore()).lore;
    finalMaxHp = Number(stagedConfig.max_hp || stagedConfig.override_hp || bossHp);
    finalCustomImageUrl = stagedConfig.custom_image_url || null;
    finalBgUrl = stagedConfig.custom_bg_url || null;

    // Clear staged_boss_config so it doesn't re-trigger, and promote staged artwork & fields to active config
    const updatedConfig = { ...(featureRow?.config || {}) };
    if (stagedConfig.game_name) updatedConfig.game_name = stagedConfig.game_name;
    if (sName) {
      updatedConfig.override_name = sName;
      updatedConfig.boss_name = sName;
    }
    if (stagedConfig.boss_title) updatedConfig.boss_title = stagedConfig.boss_title;
    if (stagedConfig.lore) updatedConfig.lore = stagedConfig.lore;
    if (stagedConfig.override_hp || stagedConfig.max_hp) updatedConfig.override_hp = finalMaxHp;
    updatedConfig.custom_image_url = stagedConfig.custom_image_url || null;
    updatedConfig.custom_bg_url = stagedConfig.custom_bg_url || null;
    if (stagedConfig.victory_image_url) updatedConfig.victory_image_url = stagedConfig.victory_image_url;
    if (stagedConfig.loss_image_url) updatedConfig.loss_image_url = stagedConfig.loss_image_url;
    if (stagedConfig.mom_image_url) updatedConfig.mom_image_url = stagedConfig.mom_image_url;
    if (stagedConfig.dad_image_url) updatedConfig.dad_image_url = stagedConfig.dad_image_url;
    if (stagedConfig.kid_image_url) updatedConfig.kid_image_url = stagedConfig.kid_image_url;

    delete updatedConfig.staged_boss_config;
    await supabase.from('guild_config').upsert(
      {
        guild_id: guildId,
        feature_key: 'weekly_boss',
        config: updatedConfig,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'guild_id,feature_key' }
    );
    clearFeatureConfigCache(guildId, 'weekly_boss');
    logger.info(`[BOSS] Deployed pre-staged weekly boss for week ${currentWeek}: ${finalBossName}`);
  } else {
    // ─── Case B: Automatic Rotation Fallback from Historical Pool ─────────────
    const rotated = await selectRotatedFallbackBoss(guildId);
    finalBossName = rotated.bossName;
    finalBossTitle = rotated.bossTitle;
    finalLore = rotated.lore;
    finalMaxHp = rotated.maxHp || bossHp;
    finalCustomImageUrl = rotated.customImageUrl;
    finalBgUrl = rotated.customBgUrl;

    const updatedConfig = {
      ...(featureRow?.config || {}),
      game_name: rotated.gameName,
      override_name: rotated.bossName,
      boss_name: rotated.bossName,
      boss_title: rotated.bossTitle,
      lore: rotated.lore,
      override_hp: finalMaxHp,
      custom_image_url: rotated.customImageUrl,
      custom_bg_url: rotated.customBgUrl,
    };
    delete updatedConfig.staged_boss_config;

    await supabase.from('guild_config').upsert(
      {
        guild_id: guildId,
        feature_key: 'weekly_boss',
        config: updatedConfig,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'guild_id,feature_key' }
    );
    clearFeatureConfigCache(guildId, 'weekly_boss');
    logger.info(`[BOSS] Deployed rotated historical boss fallback for week ${currentWeek}: ${finalBossName}`);
  }

  // Insert new weekly boss season in Supabase
  const { data: newBoss, error } = await supabase
    .from('boss_seasons')
    .insert({
      guild_id: guildId,
      week_identifier: currentWeek,
      boss_name: finalBossName,
      boss_title: finalBossTitle,
      lore: finalLore,
      custom_image_url: finalCustomImageUrl,
      custom_bg_url: finalBgUrl,
      max_hp: finalMaxHp,
      current_hp: finalMaxHp,
      is_overkill: false,
      is_defeated: false,
      mom_buff: false,
      dad_debuff: false,
      last_action: 'Weekly Boss Spawned! Pick your class to begin combat.',
    })
    .select()
    .single();

  if (error) {
    // Fallback: Re-query active boss in case of concurrent insert
    const { data: fallbackBoss } = await supabase
      .from('boss_seasons')
      .select('*')
      .eq('guild_id', guildId)
      .eq('week_identifier', currentWeek)
      .order('is_overkill', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fallbackBoss) return fallbackBoss;

    logger.error('[BOSS] Failed to create new weekly boss season:', error.message);
    return null;
  }

  return newBoss;
}

/**
 * Gets or initializes the player state for the current week.
 * Assigns 5 AP upon first interaction mid-week.
 */
async function getPlayerState(guildId, userId) {
  const currentWeek = getWeekIdentifier();

  const { data: existing } = await supabase
    .from('boss_player_states')
    .select('*')
    .eq('guild_id', guildId)
    .eq('user_id', userId)
    .eq('week_identifier', currentWeek)
    .maybeSingle();

  if (existing) return existing;

  const { data: newPlayer, error } = await supabase
    .from('boss_player_states')
    .insert({
      guild_id: guildId,
      user_id: userId,
      week_identifier: currentWeek,
      ap_remaining: 5,
      is_locked: false,
      total_damage: 0,
      weekly_points: 0,
    })
    .select()
    .maybeSingle();

  if (error || !newPlayer) {
    const { data: fallback } = await supabase
      .from('boss_player_states')
      .select('*')
      .eq('guild_id', guildId)
      .eq('user_id', userId)
      .eq('week_identifier', currentWeek)
      .maybeSingle();

    if (fallback) return fallback;

    logger.error('[BOSS] Fallback player state for user:', error?.message);
    return {
      guild_id: guildId,
      user_id: userId,
      week_identifier: currentWeek,
      ap_remaining: 5,
      is_locked: false,
      class_key: 'mom',
      total_damage: 0,
      weekly_points: 0,
    };
  }

  return newPlayer;
}

/**
 * Gets or initializes persistent RPG User Profile (level, XP, stat allocation).
 */
async function getUserProfile(guildId, userId) {
  const { data: existing } = await supabase
    .from('boss_user_profiles')
    .select('*')
    .eq('guild_id', guildId)
    .eq('user_id', userId)
    .maybeSingle();

  if (existing) {
    return {
      stat_crit: 0,
      stat_loot_boost: 0,
      stat_dmg: 0,
      stat_ap_save: 0,
      stat_xp_boost: 0,
      ...existing,
    };
  }

  // Insert minimal core columns to ensure compatibility across all DB schema versions
  const { data: newProfile, error } = await supabase
    .from('boss_user_profiles')
    .insert({
      guild_id: guildId,
      user_id: userId,
      level: 1,
      xp: 0,
      unallocated_stats: 0,
      stat_dmg: 0,
      stat_ap_save: 0,
      stat_xp_boost: 0,
    })
    .select()
    .maybeSingle();

  if (error || !newProfile) {
    const { data: fallback } = await supabase
      .from('boss_user_profiles')
      .select('*')
      .eq('guild_id', guildId)
      .eq('user_id', userId)
      .maybeSingle();

    if (fallback) return { stat_crit: 0, stat_loot_boost: 0, stat_dmg: 0, stat_ap_save: 0, stat_xp_boost: 0, ...fallback };

    logger.error('[BOSS] Schema cache fallback for user profile:', error?.message);
    return {
      guild_id: guildId,
      user_id: userId,
      level: 1,
      xp: 0,
      unallocated_stats: 0,
      stat_dmg: 0,
      stat_crit: 0,
      stat_ap_save: 0,
      stat_xp_boost: 0,
      stat_loot_boost: 0,
    };
  }

  return {
    stat_crit: 0,
    stat_loot_boost: 0,
    ...newProfile,
  };
}

/**
 * Updates player class selection (M.O.M., D.A.D., or K.I.D.).
 * Reusable until player spends first AP of the week.
 */
async function setPlayerClass(guildId, userId, classKey) {
  const currentWeek = getWeekIdentifier();
  const playerState = await getPlayerState(guildId, userId);

  if (!playerState) return { success: false, message: 'Failed to fetch player record.' };

  // If player is already this class, treat as success (seamless arena entry)
  if (playerState.class_key === classKey) {
    return { success: true, message: `✅ Continuing as **${classKey.toUpperCase()}**!` };
  }

  if (playerState.is_locked) {
    return { success: false, message: '❌ Your class is locked for this week because you have already spent AP!' };
  }

  const validClasses = ['mom', 'dad', 'kid'];
  if (!validClasses.includes(classKey)) {
    return { success: false, message: 'Invalid class selection.' };
  }

  const { error } = await supabase
    .from('boss_player_states')
    .update({ class_key: classKey, updated_at: new Date().toISOString() })
    .eq('guild_id', guildId)
    .eq('user_id', userId)
    .eq('week_identifier', currentWeek);

  if (error) {
    return { success: false, message: 'Failed to update class selection.' };
  }

  const names = { mom: '🛡️ M.O.M. (Buff Support)', dad: '🔨 D.A.D. (Debuff Setup)', kid: '⚡ K.I.D. (Nuke Combo)' };
  return { success: true, message: `✅ Selected **${names[classKey]}**! You can change class until your first AP attack.` };
}

/**
 * Allocates stat points into RPG user profile attributes.
 */
async function allocateStatPoint(guildId, userId, statType) {
  const userKey = `${guildId}:${userId}`;
  if (activeBossUsers.has(userKey)) {
    return { success: false, message: '⏳ Action in progress, please wait...' };
  }
  activeBossUsers.add(userKey);

  try {
    const profile = await getUserProfile(guildId, userId);
    if (!profile) return { success: false, message: 'Profile not found.' };

    if (profile.unallocated_stats <= 0) {
      return { success: false, message: '❌ You have no unallocated stat points available. Level up to earn more!' };
    }

    const updates = { unallocated_stats: profile.unallocated_stats - 1, updated_at: new Date().toISOString() };

    if (statType === 'dmg') {
      if ((profile.stat_dmg || 0) >= 35) {
        return { success: false, message: '❌ Damage Bonus is capped at 35 points (+35% max).' };
      }
      updates.stat_dmg = (profile.stat_dmg || 0) + 1;
    } else if (statType === 'crit') {
      if ((profile.stat_crit || 0) >= 35) {
        return { success: false, message: '❌ Critical Strike is capped at 35 points (+35% max chance).' };
      }
      updates.stat_crit = (profile.stat_crit || 0) + 1;
    } else if (statType === 'ap_save') {
      if ((profile.stat_ap_save || 0) >= 30) {
        return { success: false, message: '❌ AP Conservation is capped at 30 points (+30% max chance).' };
      }
      updates.stat_ap_save = (profile.stat_ap_save || 0) + 1;
    } else if (statType === 'xp_boost') {
      if ((profile.stat_xp_boost || 0) >= 10) {
        return { success: false, message: '❌ XP Rate Boost is capped at 10 points (+10% max boost).' };
      }
      updates.stat_xp_boost = (profile.stat_xp_boost || 0) + 1;
    } else if (statType === 'loot_boost') {
      if ((profile.stat_loot_boost || 0) >= 10) {
        return { success: false, message: '❌ Loot Multiplier is capped at 10 points (+10% max bonus).' };
      }
      updates.stat_loot_boost = (profile.stat_loot_boost || 0) + 1;
    } else {
      return { success: false, message: 'Invalid stat type.' };
    }

    const { data: updatedProfile, error } = await supabase
      .from('boss_user_profiles')
      .update(updates)
      .eq('guild_id', guildId)
      .eq('user_id', userId)
      .eq('unallocated_stats', profile.unallocated_stats)
      .gt('unallocated_stats', 0)
      .select('id')
      .maybeSingle();

    if (error || !updatedProfile) {
      return { success: false, message: 'Failed to allocate stat point.' };
    }

    return { success: true, message: `✅ Allocated 1 point into **${statType.toUpperCase()}**!` };
  } finally {
    activeBossUsers.delete(userKey);
  }
}

/**
 * Executes a player combat action (basic attack or 3 AP skill).
 */
async function executeCombatAction(guildId, userId, actionType) {
  const userKey = `${guildId}:${userId}`;
  if (activeBossUsers.has(userKey)) {
    return { success: false, message: '⏳ Action in progress, please wait...' };
  }
  activeBossUsers.add(userKey);

  try {
    const boss = await getOrCreateActiveBoss(guildId);
    const playerState = await getPlayerState(guildId, userId);
    const profile = await getUserProfile(guildId, userId);

    if (!boss || !playerState || !profile) {
      return { success: false, message: 'Failed to load combat records.' };
    }

  if (!playerState.class_key) {
    return { success: false, message: '❌ You must pick a class before performing an attack!' };
  }

  // Spend up to 5 AP, but allow players with 1-4 AP during transition week to spend all remaining AP as though it were 5
  const apCost = actionType === 'basic' ? 1 : Math.min(5, playerState.ap_remaining);

  if (playerState.ap_remaining < 1) {
    return {
      success: false,
      message: '❌ You do not have any AP remaining! You have **0 AP** left this week.',
    };
  }

  // AP Conservation Roll (+1% chance per stat_ap_save point, max 30%)
  const apSaveChance = Math.min(0.30, (profile.stat_ap_save || 0) * 0.01);
  const apConserved = Math.random() < apSaveChance;
  const actualApDeducted = apConserved ? 0 : apCost;

  // Base Damage Math
  let baseDmg = 4000;
  let skillName = 'Basic Attack';
  let isSynergy = false;
  let synergyType = null;
  let newMomBuff = Boolean(boss.mom_buff);
  let newDadDebuff = Boolean(boss.dad_debuff);

  const classKey = playerState.class_key;

  if (actionType === 'basic') {
    if (classKey === 'mom') skillName = 'Slipper Throw';
    else if (classKey === 'dad') skillName = 'Dad Slap';
    else skillName = 'iPad Throw';
    baseDmg = 4000;
  } else {
    // 5 AP Signature Skill (combines skill + 2 basic attacks)
    if (classKey === 'mom') {
      skillName = 'Guilt Trip';
      baseDmg = 23000;
      newMomBuff = true;
      // M.O.M. only sets M.O.M. Buff; never consumes or clears D.A.D. Debuff
      newDadDebuff = Boolean(boss.dad_debuff);
    } else if (classKey === 'dad') {
      skillName = 'Dad Joke';
      baseDmg = 23000;
      newDadDebuff = true;
      // D.A.D. only sets D.A.D. Debuff; never consumes or clears M.O.M. Buff
      newMomBuff = Boolean(boss.mom_buff);
    } else if (classKey === 'kid') {
      skillName = 'Grocery Meltdown';
      // ONLY K.I.D. can use and consume the buffs for combo damage
      if (boss.mom_buff && boss.dad_debuff) {
        // Full Triad Meltdown Combo (K.I.D. consumes both buffs)
        baseDmg = 68000;
        isSynergy = true;
        synergyType = 'full';
        newMomBuff = false;
        newDadDebuff = false;
      } else if (boss.mom_buff || boss.dad_debuff) {
        // 2-Class Partial Combo (K.I.D. consumes whichever buff is active)
        baseDmg = 38000;
        isSynergy = true;
        synergyType = 'partial';
        if (boss.mom_buff) newMomBuff = false;
        if (boss.dad_debuff) newDadDebuff = false;
      } else {
        // Solo Skill (No buffs active to consume)
        baseDmg = 23000;
      }
    }
  }

  // Stat Dmg Bonus (+1% per stat_dmg point, max 35%)
  const dmgMultiplier = 1 + (Math.min(35, profile.stat_dmg || 0) * 0.01);
  let totalDmg = Math.round(baseDmg * dmgMultiplier);

  // Critical Strike Roll (+1% per stat_crit point, max 35% chance for 2x DMG)
  const critChance = Math.min(0.35, (profile.stat_crit || 0) * 0.01);
  const isCrit = Math.random() < critChance;
  if (isCrit) {
    totalDmg *= 2;
  }

  // Points per AP spent: treated as full 5 AP during transition for full rewards
  const rewardApBasis = actionType === 'basic' ? 1 : 5;
  const pointsMultiplier = boss.is_overkill ? 1.5 : 1.0;
  const pointsEarned = Math.round(rewardApBasis * 2 * pointsMultiplier);

  // XP Math: 100 XP per AP spent + stat_xp_boost (+1% per point, max 10%)
  const xpMultiplier = 1 + (Math.min(10, profile.stat_xp_boost || 0) * 0.01);
  const baseXp = rewardApBasis * 100;
  const xpEarned = Math.round(baseXp * xpMultiplier * pointsMultiplier);

  // User Account XP & Level Up Math (Lv 1-100 Curve: 150 + 25L + 7L^1.35)
  const getXpRequiredForLevel = (l) => Math.round(150 + 25 * l + 7 * Math.pow(l, 1.35));

  let currentLevel = profile.level || 1;
  let currentXp = (profile.xp || 0) + xpEarned;
  let newUnallocated = profile.unallocated_stats || 0;

  while (currentLevel < 100) {
    const xpNeeded = getXpRequiredForLevel(currentLevel);
    if (currentXp >= xpNeeded) {
      currentXp -= xpNeeded;
      currentLevel += 1;
      newUnallocated += 1;
    } else {
      break;
    }
  }

  const newLevel = currentLevel;
  const newXp = currentXp;

  // Atomic Update Boss HP & Synergy State in Supabase via RPC
  let newHp = Math.max(0, boss.current_hp - totalDmg);
  let actionText = `${classKey.toUpperCase()} used ${skillName} dealt ${totalDmg.toLocaleString()} DMG`;
  if (isCrit) actionText += ' 💥 (CRITICAL STRIKE! 2x DMG)';
  if (apConserved) actionText += ' ⚡ (0 AP SPENT!)';
  if (isSynergy) actionText += ` 🔥 (${synergyType.toUpperCase()} COMBO!)`;

  const apContribPoints = Math.round((apConserved ? 0 : rewardApBasis) * 2 * pointsMultiplier);
  let newAp = Math.max(0, playerState.ap_remaining - actualApDeducted);

  // Try atomic RPC function first
  const { data: rpcRes, error: rpcErr } = await supabase.rpc('apply_boss_attack_result', {
    p_boss_id: boss.id,
    p_player_state_id: playerState.id,
    p_profile_id: profile.id,
    p_damage: totalDmg,
    p_mom_buff: newMomBuff,
    p_dad_debuff: newDadDebuff,
    p_action_text: actionText,
    p_user_id: userId,
    p_ap_deducted: actualApDeducted,
    p_ap_contrib_points: apContribPoints,
    p_new_level: newLevel,
    p_new_xp: newXp,
    p_new_unallocated: newUnallocated,
    p_guild_id: guildId,
    p_week_identifier: boss.week_identifier,
    p_action_type: actionType,
    p_class_key: classKey,
    p_skill_name: skillName,
    p_points_earned: pointsEarned,
    p_xp_earned: xpEarned,
    p_is_synergy: isSynergy,
    p_synergy_type: synergyType,
    p_ap_conserved: apConserved,
  });

  if (!rpcErr && rpcRes && rpcRes.length > 0) {
    newHp = Number(rpcRes[0].new_boss_hp);
    newAp = Number(rpcRes[0].new_player_ap);
  } else {
    if (rpcErr) {
      logger.warn('[BOSS] RPC apply_boss_attack_result warning, using atomic table fallback:', rpcErr.message);
    }
    // Fallback: Atomic table updates
    const { error: bossErr } = await supabase
      .from('boss_seasons')
      .update({
        current_hp: newHp,
        mom_buff: newMomBuff,
        dad_debuff: newDadDebuff,
        last_action: actionText,
        last_action_by: userId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', boss.id);

    if (bossErr) {
      logger.error('[BOSS] Failed to update boss HP:', bossErr.message);
      return { success: false, message: 'Failed to process attack.' };
    }

    newAp = Math.max(0, playerState.ap_remaining - actualApDeducted);
    const newWeeklyPoints = (playerState.weekly_points || 0) + apContribPoints;
    await supabase
      .from('boss_player_states')
      .update({
        ap_remaining: newAp,
        is_locked: true,
        total_damage: playerState.total_damage + totalDmg,
        weekly_points: newWeeklyPoints,
        updated_at: new Date().toISOString(),
      })
      .eq('id', playerState.id);

    await supabase
      .from('boss_user_profiles')
      .update({
        level: newLevel,
        xp: newXp,
        unallocated_stats: newUnallocated,
        updated_at: new Date().toISOString(),
      })
      .eq('id', profile.id);

    await supabase.from('boss_transactions').insert({
      guild_id: guildId,
      user_id: userId,
      week_identifier: boss.week_identifier,
      action_type: actionType,
      class_key: classKey,
      skill_name: skillName,
      damage_dealt: totalDmg,
      points_earned: pointsEarned,
      xp_earned: xpEarned,
      is_synergy: isSynergy,
      synergy_type: synergyType,
      ap_conserved: apConserved,
    });
  }

  // Trigger Weekly Boss Quest Completion in Vault
  const { handleBossQuestCompletion } = require('./vault');
  await handleBossQuestCompletion(userId, guildId).catch(() => {});

  // Check Boss Defeat & Spawn Overkill Mode or Resolve Overkill Defeat
  if (newHp <= 0) {
    if (!boss.is_overkill) {
      await triggerOverkillRevival(guildId, boss);
    } else {
      await handleOverkillDefeat(guildId, boss);
    }
  }

    return {
      success: true,
      damageDealt: totalDmg,
      pointsEarned,
      xpEarned,
      apRemaining: newAp,
      apConserved,
      leveledUp: newLevel > profile.level,
      newLevel,
      isSynergy,
      synergyType,
      skillName,
    };
  } finally {
    activeBossUsers.delete(userKey);
  }
}

/**
 * Returns effective AP used for slay-point rewards so players who conserve 0 AP via AP Save still get participation credit.
 */
function getEffectiveApUsed(playerState) {
  const rawApUsed = Math.max(0, 5 - (playerState?.ap_remaining ?? 5));
  if (rawApUsed > 0) return rawApUsed;
  return (playerState?.total_damage || 0) > 0 ? 5 : 0;
}

/**
 * Triggers Overkill Mode when the main boss HP reaches 0, awarding 1.5 AP-scaled fixed points to participants.
 */
async function triggerOverkillRevival(guildId, boss) {
  // Mark main boss as defeated atomically (prevent duplicate triggers under concurrent attacks)
  const { data: updatedBoss } = await supabase
    .from('boss_seasons')
    .update({ is_defeated: true, current_hp: 0 })
    .eq('id', boss.id)
    .eq('is_defeated', false)
    .select('id');

  if (!updatedBoss || updatedBoss.length === 0) return;

  // Distribute 1.5 AP-Scaled Fixed Slay Points (₱ PHP / Vault Coins 1:1) to all active participants
  try {
    const { awardCoins } = require('./vault');
    const { data: participants } = await supabase
      .from('boss_player_states')
      .select('*')
      .eq('guild_id', guildId)
      .eq('week_identifier', boss.week_identifier);

    const activeParticipants = (participants || []).filter((p) => getEffectiveApUsed(p) > 0);
    const BATCH_SIZE = 8;
    for (let i = 0; i < activeParticipants.length; i += BATCH_SIZE) {
      const batch = activeParticipants.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (p) => {
          const apUsed = getEffectiveApUsed(p);
          const slayPoints = Number(((apUsed / 5) * 1.5).toFixed(2));
          await supabase
            .from('boss_player_states')
            .update({ weekly_points: slayPoints })
            .eq('id', p.id);

          await awardCoins(p.user_id, guildId, slayPoints, 'boss_main_slay', null).catch(() => {});
          logger.info(`[BOSS] Main Boss Defeated: Awarded ${slayPoints} points to ${p.user_id} (${apUsed}/5 AP used)`);
        })
      );
    }
  } catch (err) {
    logger.error('[BOSS] Error distributing Main Boss slay points:', err.message);
  }

  // Delete existing overkill boss season for this week before inserting new overkill spawn
  await supabase
    .from('boss_seasons')
    .delete()
    .eq('guild_id', guildId)
    .eq('week_identifier', boss.week_identifier)
    .eq('is_overkill', true);

  // Spawn Overkill Boss with refreshed HP
  const overkillName = `ERROR-MOD: Backup System Activated! (${boss.boss_name.replace(/^ERROR-MOD: Corrupted /, '')})`;
  await supabase
    .from('boss_seasons')
    .insert({
      guild_id: guildId,
      week_identifier: boss.week_identifier,
      boss_name: overkillName,
      boss_title: '🔥 OVERKILL RECOVERY PHASE (1.5x BONUS XP & POINTS)',
      lore: 'Emergency backup matrix online! Defeat the Overkill Boss to earn 1.5x bonus points for your server!',
      max_hp: boss.max_hp,
      current_hp: boss.max_hp,
      is_overkill: true,
      is_defeated: false,
      custom_image_url: boss.custom_image_url || null,
      custom_bg_url: boss.custom_bg_url || null,
      mom_buff: false,
      dad_debuff: false,
      last_action: '⚡ OVERKILL MODE ACTIVATED! Emergency Backup System online.',
    });

  await logBotEvent(guildId, 'boss_overkill_spawn', null, { week: boss.week_identifier });
}

/**
 * Handles Overkill Boss defeat, updating participants' points to 2.5 AP-scaled fixed points.
 */
async function handleOverkillDefeat(guildId, boss) {
  const { data: updatedBoss } = await supabase
    .from('boss_seasons')
    .update({ is_defeated: true, current_hp: 0 })
    .eq('id', boss.id)
    .eq('is_defeated', false)
    .select('id');

  if (!updatedBoss || updatedBoss.length === 0) return;

  try {
    const { awardCoins } = require('./vault');
    const { data: participants } = await supabase
      .from('boss_player_states')
      .select('*')
      .eq('guild_id', guildId)
      .eq('week_identifier', boss.week_identifier);

    const activeParticipants = (participants || []).filter((p) => getEffectiveApUsed(p) > 0);
    const BATCH_SIZE = 8;
    for (let i = 0; i < activeParticipants.length; i += BATCH_SIZE) {
      const batch = activeParticipants.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (p) => {
          const apUsed = getEffectiveApUsed(p);
          const overkillPoints = Number(((apUsed / 5) * 2.5).toFixed(2));
          const prevPoints = Number(p.weekly_points || 0);
          const delta = Math.max(0, overkillPoints - prevPoints);

          await supabase
            .from('boss_player_states')
            .update({ weekly_points: overkillPoints })
            .eq('id', p.id);

          if (delta > 0) {
            await awardCoins(p.user_id, guildId, delta, 'boss_overkill_slay', null).catch(() => {});
          }
          logger.info(`[BOSS] Overkill Boss Defeated: Updated ${p.user_id} to ${overkillPoints} points (1.5x multiplier)`);
        })
      );
    }
  } catch (err) {
    logger.error('[BOSS] Error distributing Overkill Boss slay points:', err.message);
  }

  await logBotEvent(guildId, 'boss_overkill_defeated', null, { week: boss.week_identifier });
}

/**
 * Concludes the Weekly Boss Battle on Saturday 23:59 GMT+8 and updates the public Victory Card on Discord.
 */
async function concludeWeeklyBossBattle(guildId, client = null) {
  const boss = await getOrCreateActiveBoss(guildId);
  if (!boss) return;

  // If the boss reached Overkill mode, the main Weekly Boss was ALREADY defeated!
  const isDefeated = Boolean(boss.is_overkill || boss.is_defeated || Number(boss.current_hp) <= 0);

  await supabase
    .from('boss_seasons')
    .update({ is_concluded: true, is_defeated: isDefeated, updated_at: new Date().toISOString() })
    .eq('id', boss.id);

  if (boss.is_overkill && Number(boss.current_hp) <= 0 && !boss.is_defeated) {
    await handleOverkillDefeat(guildId, boss);
  } else if (!isDefeated) {
    await logBotEvent(guildId, 'boss_escaped', null, {
      week: boss.week_identifier,
      remaining_hp: Number(boss.current_hp),
      max_hp: Number(boss.max_hp),
    });
    logger.info(`[BOSS CONCLUDE] Weekly Boss escaped for guild ${guildId}: ${boss.current_hp}/${boss.max_hp} HP remaining.`);
  } else {
    await logBotEvent(guildId, 'boss_defeated', null, {
      week: boss.week_identifier,
      is_overkill: Boolean(boss.is_overkill),
      remaining_hp: Number(boss.current_hp),
      max_hp: Number(boss.max_hp),
    });
    logger.info(`[BOSS CONCLUDE] Weekly Boss concluded victorious for guild ${guildId} (Overkill: ${Boolean(boss.is_overkill)}).`);
  }

  try {
    const { buildPublicBossEmbedPayload } = require('../../commands/boss');
    const { data: featureRow } = await supabase
      .from('guild_config')
      .select('config')
      .eq('guild_id', guildId)
      .eq('feature_key', 'weekly_boss')
      .maybeSingle();

    const channelId = featureRow?.config?.last_channel_id || featureRow?.config?.channel_id;
    const messageId = featureRow?.config?.last_message_id;

    if (channelId && client) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && channel.isTextBased()) {
        let publicMsg = messageId ? await channel.messages.fetch(messageId).catch(() => null) : null;
        if (!publicMsg) {
          const recent = await channel.messages.fetch({ limit: 15 }).catch(() => null);
          if (recent) {
            publicMsg = recent.find(
              (m) =>
                m.author.id === client.user.id &&
                m.embeds.some((e) => e.title?.includes('Weekly Boss') || e.title?.includes('OVERKILL') || e.title?.includes('VICTORY') || e.title?.includes('ESCAPED'))
            );
          }
        }
        if (publicMsg) {
          const payload = await buildPublicBossEmbedPayload(guildId);
          await publicMsg.edit(payload);
          logger.info(`[BOSS CONCLUDE] Successfully updated Victory Card for guild ${guildId}`);
        }
      }
    }
  } catch (err) {
    logger.error(`[BOSS CONCLUDE] Error updating Victory Card for guild ${guildId}:`, err.message);
  }
}

/**
 * Spawns/retrieves the active weekly boss and posts/edits the public Boss Card in Discord.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 * @param {object} [opts]
 * @param {boolean} [opts.forceNewPost=false] When true (Monday reset): deletes all existing bot-owned
 *   boss cards in the channel and always posts a brand new message. When false (Realtime live update):
 *   edits the existing card in place, or posts if none found.
 */
const spawningBossGuilds = new Set();

async function spawnAndAnnounceWeeklyBoss(client, guildId, { forceNewPost = false } = {}) {
  if (spawningBossGuilds.has(guildId)) {
    logger.warn(`[BOSS SPAWN] Spawn/announce already in progress for guild ${guildId}, skipping concurrent call.`);
    return null;
  }
  spawningBossGuilds.add(guildId);

  let boss = null;
  try {
    boss = await getOrCreateActiveBoss(guildId);
    if (!boss) return null;

    const { buildPublicBossEmbedPayload } = require('../../commands/boss');
    const { data: featureRow } = await supabase
      .from('guild_config')
      .select('config')
      .eq('guild_id', guildId)
      .eq('feature_key', 'weekly_boss')
      .maybeSingle();

    const channelId = featureRow?.config?.last_channel_id || featureRow?.config?.channel_id;
    if (!channelId || !client) {
      logger.warn(`[BOSS SPAWN] No channel ID configured for weekly_boss in guild ${guildId}`);
      return boss;
    }

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      logger.warn(`[BOSS SPAWN] Configured boss channel ${channelId} not accessible in guild ${guildId}`);
      return boss;
    }

    const payload = await buildPublicBossEmbedPayload(guildId);

    if (forceNewPost) {
      // ── Monday Reset: scan channel and delete every bot-owned boss card ──────
      try {
        const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
        if (recent) {
          const bossMessages = recent.filter(
            (m) =>
              m.author.id === client.user.id &&
              m.embeds.some(
                (e) =>
                  e.title?.includes('Weekly Boss') ||
                  e.title?.includes('OVERKILL') ||
                  e.title?.includes('VICTORY') ||
                  e.title?.includes('ESCAPED')
              )
          );
          if (bossMessages.size > 0) {
            // Bulk delete if all under 14 days; fall back to individual deletes otherwise
            const ids = bossMessages.map((m) => m.id);
            const cutoff = Date.now() - 13 * 24 * 60 * 60 * 1000; // 13 days
            const allRecent = bossMessages.every((m) => m.createdTimestamp > cutoff);
            if (allRecent && ids.length > 1) {
              await channel.bulkDelete(ids).catch(() => null);
            } else {
              for (const m of bossMessages.values()) {
                await m.delete().catch(() => null);
              }
            }
            logger.info(`[BOSS SPAWN] Cleared ${bossMessages.size} old boss card(s) from channel ${channelId}`);
          }
        }
      } catch (cleanErr) {
        logger.warn('[BOSS SPAWN] Could not clean old boss cards (non-fatal):', cleanErr.message);
      }

      // Post the fresh card
      const newMsg = await channel.send(payload);
      if (newMsg?.id) {
        const { data: latestRow } = await supabase
          .from('guild_config')
          .select('config')
          .eq('guild_id', guildId)
          .eq('feature_key', 'weekly_boss')
          .maybeSingle();
        await supabase.from('guild_config').upsert(
          {
            guild_id: guildId,
            feature_key: 'weekly_boss',
            config: { ...(latestRow?.config || featureRow?.config || {}), last_message_id: newMsg.id, last_channel_id: channelId },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'guild_id,feature_key' }
        );
        clearFeatureConfigCache(guildId, 'weekly_boss');
        logger.info(`[BOSS SPAWN] Posted fresh Weekly Boss card for new week in channel ${channelId}`);
      }
    } else {
      // ── Realtime Update: edit existing card or post if missing ───────────────
      let messageId = featureRow?.config?.last_message_id;
      let publicMsg = messageId ? await channel.messages.fetch(messageId).catch(() => null) : null;

      if (!publicMsg) {
        const recent = await channel.messages.fetch({ limit: 15 }).catch(() => null);
        if (recent) {
          publicMsg = recent.find(
            (m) =>
              m.author.id === client.user.id &&
              m.embeds.some((e) => e.title?.includes('Weekly Boss') || e.title?.includes('OVERKILL') || e.title?.includes('VICTORY') || e.title?.includes('ESCAPED'))
          );
        }
      }

      if (publicMsg) {
        await publicMsg.edit(payload);
        logger.info(`[BOSS SPAWN] Updated existing Weekly Boss card in channel ${channelId}`);
      } else {
        const newMsg = await channel.send(payload);
        if (newMsg?.id) {
          const { data: latestRow } = await supabase
            .from('guild_config')
            .select('config')
            .eq('guild_id', guildId)
            .eq('feature_key', 'weekly_boss')
            .maybeSingle();
          await supabase.from('guild_config').upsert(
            {
              guild_id: guildId,
              feature_key: 'weekly_boss',
              config: { ...(latestRow?.config || featureRow?.config || {}), last_message_id: newMsg.id, last_channel_id: channelId },
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'guild_id,feature_key' }
          );
          clearFeatureConfigCache(guildId, 'weekly_boss');
          logger.info(`[BOSS SPAWN] Posted new Weekly Boss card to channel ${channelId}`);
        }
      }
    }
  } catch (err) {
    logger.error(`[BOSS SPAWN] Error announcing weekly boss for guild ${guildId}:`, err.message);
  } finally {
    spawningBossGuilds.delete(guildId);
  }

  return boss;
}

module.exports = {
  FALLBACK_BOSS_POOL,
  selectRotatedFallbackBoss,
  getWeekIdentifier,
  getOrCreateActiveBoss,
  getPlayerState,
  getUserProfile,
  setPlayerClass,
  allocateStatPoint,
  executeCombatAction,
  executeBossAction: executeCombatAction,
  getEffectiveApUsed,
  generateGlitchBossLore,
  concludeWeeklyBossBattle,
  spawnAndAnnounceWeeklyBoss,
};

