const { Events } = require('discord.js');
const { supabase } = require('../lib/supabase');
const logger = require('../lib/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  /**
   * @param {import('discord.js').Client} client
   */
  async execute(client) {
    logger.info(`[READY] Bot online as ${client.user.tag} (${client.user.id})`);
    logger.info(`[READY] Serving ${client.guilds.cache.size} guild(s)`);

    // Update health heartbeat on startup for all guilds the bot belongs to
    const guilds = client.guilds.cache.map(g => g.id);
    if (guilds.length === 0 && process.env.DISCORD_GUILD_ID) {
      guilds.push(process.env.DISCORD_GUILD_ID);
    }

    for (const guildId of guilds) {
      try {
        await supabase.from('bot_health').upsert(
          {
            guild_id: guildId,
            last_seen: new Date().toISOString(),
            uptime_start: new Date().toISOString(),
            bot_version: require('../../package.json').version,
          },
          { onConflict: 'guild_id' }
        );
      } catch (err) {
        logger.error(`[READY] Failed to upsert bot health for guild ${guildId}:`, err.message);
      }
    }

    // Set rich presence
    client.user.setPresence({
      activities: [{ name: 'Every Nation 🏰', type: 0 }],
      status: 'online',
    });

    // Initialize voice tracking scan & heartbeat ticker
    try {
      const { initVoiceTracking } = require('./voiceStateUpdate');
      await initVoiceTracking(client);
      logger.info('[READY] Voice tracking scan & 1-min heartbeat initialized.');
    } catch (vErr) {
      logger.error('[READY] Failed to initialize voice tracking:', vErr.message);
    }

    // Initialize temporary voice channel system & cleanup abandoned rooms
    try {
      const { initTempVoiceCleanup } = require('../modules/social/tempVoice');
      await initTempVoiceCleanup(client);
    } catch (tvErr) {
      logger.error('[READY] Failed to initialize temp voice cleanup:', tvErr.message);
    }

    // Initialize automated invite link tracker (Option 3 Hybrid)
    try {
      const { initInviteTracker } = require('../modules/gaming/recruitment');
      await initInviteTracker(client);
    } catch (iErr) {
      logger.error('[READY] Failed to initialize invite tracker:', iErr.message);
    }
  },
};
