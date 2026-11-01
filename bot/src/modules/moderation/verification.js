const {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  UserSelectMenuBuilder,
  EmbedBuilder,
  ButtonStyle,
  ButtonBuilder,
} = require('discord.js');
const { supabase, getFeatureConfig, logBotEvent } = require('../../lib/supabase');
const logger = require('../../lib/logger');

// ─── Game Branch Options ───────────────────────────────────────────────────────
const GAME_BRANCHES = [
  'Where Winds Meet', 'Palworld', 'Wuwa', 'Hoyoverse', 'Enfi',
  'POE', 'BG3', 'D4', 'Minecraft', 'Phasmo', 'REPO', 'PEAK',
  'Subnautica 2', 'Devour', 'Demonologist', 'Valorant', 'CS2',
  'COD', 'HoK', 'ML', 'LOL', 'Others',
];

// ─── Discovery Sources ─────────────────────────────────────────────────────────
const DISCOVERY_SOURCES = [
  'TikTok Content',
  'Discord Server Discovery',
  'Streamer Community',
  'YouTube Recommendation',
  'Word of Mouth',
];

const MONTHS = [
  { name: 'January ❄️', value: '01' },
  { name: 'February 💖', value: '02' },
  { name: 'March 🍀', value: '03' },
  { name: 'April 🌸', value: '04' },
  { name: 'May 🌼', value: '05' },
  { name: 'June ☀️', value: '06' },
  { name: 'July 🏖️', value: '07' },
  { name: 'August 🍉', value: '08' },
  { name: 'September 🍂', value: '09' },
  { name: 'October 🎃', value: '10' },
  { name: 'November 🦃', value: '11' },
  { name: 'December 🎄', value: '12' },
];

const DAYS_1_15 = Array.from({ length: 15 }, (_, i) => String(i + 1).padStart(2, '0'));
const DAYS_16_31 = Array.from({ length: 16 }, (_, i) => String(i + 16).padStart(2, '0'));

const MAX_DAYS_BY_MONTH = {
  '01': 31, '02': 29, '03': 31, '04': 30, '05': 31, '06': 30,
  '07': 31, '08': 31, '09': 30, '10': 31, '11': 30, '12': 31,
};

function getMonthName(value) {
  return MONTHS.find(m => m.value === value)?.name || value;
}

// Temporary in-memory store for partial verification data (pending dropdowns)
// Key: userId, Value: { indianName, ign, ignList, birthday, birthMonth, birthDayGroup, birthDay, step }
const pendingVerifications = new Map();

/**
 * Step 1 — Opens the verification modal when user clicks "Verify Here"
 * @param {import('discord.js').ButtonInteraction} interaction
 */
async function handleVerifyButton(interaction) {
  try {
    // Check if already verified in Discord (checks if they have the verified role)
    const featureConfig = await getFeatureConfig(interaction.guild.id, 'gatekeeper');
    const config = featureConfig?.config || {};
    const verifiedRoleId = config.verified_role_id;

    const hasVerifiedRole = verifiedRoleId && interaction.member.roles.cache.has(verifiedRoleId);

    if (hasVerifiedRole) {
      // Check if they are registered in the database
      const { data: dbUser } = await supabase
        .from('verified_members')
        .select('discord_id')
        .eq('discord_id', interaction.user.id)
        .eq('guild_id', interaction.guild.id)
        .maybeSingle();

      if (dbUser) {
        return interaction.reply({
          content: '✅ You are already verified! If you need to change your registered IGNs or birthday, please contact an administrator.',
          ephemeral: true,
        });
      }
    }

    const modal = new ModalBuilder()
      .setCustomId('verify_modal')
      .setTitle(`${interaction.guild.name.slice(0, 45)} — Member Registration`);

    const indianNameInput = new TextInputBuilder()
      .setCustomId('indian_name')
      .setLabel('Discord Nickname *')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('Enter your preferred server nickname')
      .setRequired(true)
      .setMaxLength(32);

    const discoveryInput = new TextInputBuilder()
      .setCustomId('discovery_source')
      .setLabel('Where did you find us? *')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('e.g. TikTok, Reddit, Steam, Friend, etc.')
      .setRequired(true)
      .setMaxLength(100);

    modal.addComponents(
      new ActionRowBuilder().addComponents(indianNameInput),
      new ActionRowBuilder().addComponents(discoveryInput),
    );

    await interaction.showModal(modal);
  } catch (err) {
    logger.error('[VERIFICATION] handleVerifyButton error:', err.message || err);
  }
}

/**
 * Step 2 — Stores partial data, sends ephemeral IGN selection message
 * @param {import('discord.js').ModalSubmitInteraction} interaction
 */
async function handleVerifyModalSubmit(interaction) {
  try {
    const indianName = interaction.fields.getTextInputValue('indian_name').trim();
    const discoverySource = interaction.fields.getTextInputValue('discovery_source').trim();

    // Store partial data, starting with IGN setup step
    const pending = {
      indianName,
      discoverySource,
      inviterId: null,
      ignList: [],
      ign: null,
      birthday: null,
      birthMonth: null,
      birthDayGroup: null,
      birthDay: null,
      step: 'ign',
    };
    pendingVerifications.set(interaction.user.id, pending);

    await sendIGNStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleVerifyModalSubmit error:', err.message || err);
  }
}

/**
 * Renders the IGN list step (ephemeral message with buttons to add or proceed)
 */
async function sendIGNStep(interaction, pending) {
  const listContent = pending.ignList.length > 0
    ? pending.ignList.map(item => `• **${item.game}**: ${item.ign}`).join('\n')
    : '• *None added yet*';

  const addButton = new ButtonBuilder()
    .setCustomId('verify_ign_add')
    .setLabel('➕ Add Game IGN')
    .setStyle(ButtonStyle.Primary);

  const nextButton = new ButtonBuilder()
    .setCustomId('verify_ign_next')
    .setLabel('⏭️ Next / Done')
    .setStyle(ButtonStyle.Success);

  const row = new ActionRowBuilder().addComponents(addButton, nextButton);
  const content = `🎮 **Step 2 of 5 — In-Game Names (IGNs)**
*Add your in-game names for the games you play so they can be logged in our database.*

**Current IGNs:**
${listContent}`;

  if (interaction.isModalSubmit() && interaction.customId === 'verify_modal') {
    await interaction.reply({
      content,
      components: [row],
      ephemeral: true,
    });
  } else {
    await interaction.update({
      content,
      components: [row],
    });
  }
}

/**
 * Responds to "Add Game IGN" button click by showing the IGN modal
 */
async function handleIGNAddClick(interaction) {
  try {
    const modal = new ModalBuilder()
      .setCustomId('verify_ign_modal')
      .setTitle('Add In-Game Name (IGN)');

    const gameInput = new TextInputBuilder()
      .setCustomId('ign_game')
      .setLabel('Game Name *')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('e.g. Valorant, Wuwa, Minecraft')
      .setRequired(true)
      .setMaxLength(32);

    const ignInput = new TextInputBuilder()
      .setCustomId('ign_name')
      .setLabel('In-Game Name (IGN) *')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('e.g. Player#1234, MyName')
      .setRequired(true)
      .setMaxLength(64);

    modal.addComponents(
      new ActionRowBuilder().addComponents(gameInput),
      new ActionRowBuilder().addComponents(ignInput)
    );

    await interaction.showModal(modal);
  } catch (err) {
    logger.error('[VERIFICATION] handleIGNAddClick error:', err.message || err);
  }
}

/**
 * Handles adding the new IGN from the modal and refreshes the step message
 */
async function handleIGNModalSubmit(interaction) {
  try {
    const game = interaction.fields.getTextInputValue('ign_game').trim();
    const ign = interaction.fields.getTextInputValue('ign_name').trim();

    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    pending.ignList.push({ game, ign });
    pendingVerifications.set(interaction.user.id, pending);

    await sendIGNStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleIGNModalSubmit error:', err.message || err);
  }
}

/**
 * Processes completed IGN list and moves to the Who Invited You step
 */
async function handleIGNNext(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    // Format IGN list into string for database storage
    pending.ign = pending.ignList.map(item => `${item.game}: ${item.ign}`).join('\n') || null;
    pending.step = 'inviter';
    pendingVerifications.set(interaction.user.id, pending);

    await sendInviterStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleIGNNext error:', err.message || err);
  }
}

/**
 * Step 3 — Who Invited You? (Discord Searchable Member Select Menu + Skip Button)
 */
async function sendInviterStep(interaction, pending) {
  const userSelect = new UserSelectMenuBuilder()
    .setCustomId('verify_inviter_select')
    .setPlaceholder('Search & select the friend who invited you...')
    .setMaxValues(1);

  const skipButton = new ButtonBuilder()
    .setCustomId('verify_inviter_skip')
    .setLabel('⏭️ Skip / Joined on my own')
    .setStyle(ButtonStyle.Secondary);

  const embed = new EmbedBuilder()
    .setColor(0x8B5CF6)
    .setTitle('🤝 Step 3 of 5 — Who invited you to Every Nation?')
    .setDescription(
      'Did a friend invite you here? Tag them below to award them community recruitment badge points!\n\n' +
      '• **Search & select your friend** from the member dropdown below.\n' +
      '• If you joined independently or don\'t know, click **⏭️ Skip / Joined on my own**.'
    );

  const row1 = new ActionRowBuilder().addComponents(userSelect);
  const row2 = new ActionRowBuilder().addComponents(skipButton);

  const payload = { embeds: [embed], content: null, components: [row1, row2] };
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(payload);
  } else {
    await interaction.update(payload);
  }
}

async function handleInviterSelect(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    const selectedUserId = interaction.values[0];
    if (selectedUserId === interaction.user.id) {
      return interaction.reply({
        content: '❌ You cannot select yourself as your inviter! Please select your friend or click Skip.',
        ephemeral: true,
      });
    }

    pending.inviterId = selectedUserId;
    pending.step = 'birthday';
    pendingVerifications.set(interaction.user.id, pending);

    await sendBirthdayStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleInviterSelect error:', err.message || err);
  }
}

async function handleInviterSkip(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    pending.inviterId = null;
    pending.step = 'birthday';
    pendingVerifications.set(interaction.user.id, pending);

    await sendBirthdayStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleInviterSkip error:', err.message || err);
  }
}

/**
 * Renders the birthday selection step (ephemeral message with dynamic select menus)
 */
async function sendBirthdayStep(interaction, pending) {
  const maxDayForMonth = pending.birthMonth ? (MAX_DAYS_BY_MONTH[pending.birthMonth] || 31) : 31;
  if (pending.birthDay && parseInt(pending.birthDay, 10) > maxDayForMonth) {
    pending.birthDay = null;
  }

  const monthSelect = new StringSelectMenuBuilder()
    .setCustomId('verify_birth_month')
    .setPlaceholder(pending.birthMonth ? `Month: ${getMonthName(pending.birthMonth)}` : '📅 Select Month')
    .addOptions(
      MONTHS.map(m => new StringSelectMenuOptionBuilder().setLabel(m.name).setValue(m.value))
    );

  const upperRangeLabel = `Days 16-${maxDayForMonth}`;
  const dayGroupSelect = new StringSelectMenuBuilder()
    .setCustomId('verify_birth_day_group')
    .setPlaceholder(pending.birthDayGroup ? `Day Range: ${pending.birthDayGroup === '16-31' ? `16-${maxDayForMonth}` : pending.birthDayGroup}` : '📅 Select Day Range')
    .addOptions([
      new StringSelectMenuOptionBuilder().setLabel('Days 1-15').setValue('1-15'),
      new StringSelectMenuOptionBuilder().setLabel(upperRangeLabel).setValue('16-31'),
    ]);

  const rows = [];
  rows.push(new ActionRowBuilder().addComponents(monthSelect));
  rows.push(new ActionRowBuilder().addComponents(dayGroupSelect));

  // Dynamically show the specific day selector only when a range group is selected
  if (pending.birthDayGroup) {
    const rawDays = pending.birthDayGroup === '1-15' ? DAYS_1_15 : DAYS_16_31;
    const days = rawDays.filter(d => parseInt(d, 10) <= maxDayForMonth);
    const daySelect = new StringSelectMenuBuilder()
      .setCustomId('verify_birth_day')
      .setPlaceholder(pending.birthDay ? `Day: ${pending.birthDay}` : `📅 Select Day (${pending.birthDayGroup === '16-31' ? `16-${maxDayForMonth}` : pending.birthDayGroup})`)
      .addOptions(
        days.map(d => new StringSelectMenuOptionBuilder().setLabel(`Day ${d}`).setValue(d))
      );
    rows.push(new ActionRowBuilder().addComponents(daySelect));
  }

  const confirmButton = new ButtonBuilder()
    .setCustomId('verify_birthday_confirm')
    .setLabel('✅ Confirm Birthday')
    .setStyle(ButtonStyle.Success)
    .setDisabled(!pending.birthMonth || !pending.birthDay);

  const skipButton = new ButtonBuilder()
    .setCustomId('verify_birthday_skip')
    .setLabel('⏭️ Skip Birthday')
    .setStyle(ButtonStyle.Secondary);

  rows.push(new ActionRowBuilder().addComponents(confirmButton, skipButton));

  const content = `📅 **Step 3 of 5** — Please select your Birthday (Month & Day):
${pending.birthMonth ? `• **Month**: ${getMonthName(pending.birthMonth)}` : '• *Month not selected*'}
${pending.birthDayGroup ? `• **Day Range**: ${pending.birthDayGroup === '16-31' ? `16-${maxDayForMonth}` : pending.birthDayGroup}` : '• *Day range not selected*'}
${pending.birthDay ? `• **Day**: ${pending.birthDay}` : '• *Day not selected*'}`;

  await interaction.update({
    content,
    components: rows,
  });
}

async function handleBirthMonthSelect(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    pending.birthMonth = interaction.values[0];
    pendingVerifications.set(interaction.user.id, pending);

    await sendBirthdayStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleBirthMonthSelect error:', err.message || err);
  }
}

async function handleBirthDayGroupSelect(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    const newGroup = interaction.values[0];
    if (pending.birthDayGroup !== newGroup) {
      pending.birthDayGroup = newGroup;
      pending.birthDay = null; // Clear day if switching groups
    }
    pendingVerifications.set(interaction.user.id, pending);

    await sendBirthdayStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleBirthDayGroupSelect error:', err.message || err);
  }
}

async function handleBirthDaySelect(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    pending.birthDay = interaction.values[0];
    pendingVerifications.set(interaction.user.id, pending);

    await sendBirthdayStep(interaction, pending);
  } catch (err) {
    logger.error('[VERIFICATION] handleBirthDaySelect error:', err.message || err);
  }
}

async function handleBirthdayConfirm(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    pending.birthday = `${pending.birthMonth}/${pending.birthDay}`;
    pending.step = 'game_branch';
    pendingVerifications.set(interaction.user.id, pending);

    await sendGameBranchStep(interaction);
  } catch (err) {
    logger.error('[VERIFICATION] handleBirthdayConfirm error:', err.message || err);
  }
}

async function handleBirthdaySkip(interaction) {
  try {
    const pending = pendingVerifications.get(interaction.user.id);
    if (!pending) {
      return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
    }

    pending.birthday = null;
    pending.step = 'game_branch';
    pendingVerifications.set(interaction.user.id, pending);

    await sendGameBranchStep(interaction);
  } catch (err) {
    logger.error('[VERIFICATION] handleBirthdaySkip error:', err.message || err);
  }
}

/**
 * Step 5 — Sends primary game branch dropdown
 */
async function sendGameBranchStep(interaction) {
  const gameBranchSelect = new StringSelectMenuBuilder()
    .setCustomId('verify_game_branch')
    .setPlaceholder('Select your Primary Game Branch *')
    .addOptions(
      GAME_BRANCHES.map(game =>
        new StringSelectMenuOptionBuilder().setLabel(game).setValue(game)
      )
    );

  const payload = {
    embeds: [],
    content: '🌿 **Step 5 of 5** — Select your Primary Game Branch:',
    components: [new ActionRowBuilder().addComponents(gameBranchSelect)],
  };

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(payload);
  } else {
    await interaction.update(payload);
  }
}

/**
 * Backwards compatibility for in-flight discovery step
 */
async function sendDiscoveryStep(interaction) {
  return await sendGameBranchStep(interaction);
}

async function handleDiscoverySelect(interaction) {
  return await sendGameBranchStep(interaction);
}

/**
 * Step 5 — Completes verification: writes DB, grants roles, syncs nickname, records invite
 * @param {import('discord.js').StringSelectMenuInteraction} interaction
 */
async function handleGameBranchSelect(interaction) {
  const pending = pendingVerifications.get(interaction.user.id);
  if (!pending) {
    return interaction.reply({ content: '❌ Session expired. Please click Verify Here again.', ephemeral: true });
  }

  const gameBranch = interaction.values[0];
  const { indianName, ign, birthday, discoverySource, inviterId } = pending;
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  await interaction.deferUpdate();

  try {
    // 1. Write to Supabase
    const { error: dbError } = await supabase.from('verified_members').upsert(
      {
        discord_id: userId,
        guild_id: guildId,
        indian_name: indianName,
        discovery_source: discoverySource || 'Community Member',
        ign,
        game_branch: gameBranch,
        birthday,
        verified_at: new Date().toISOString(),
      },
      { onConflict: 'discord_id,guild_id' }
    );

    if (dbError) throw new Error(dbError.message);

    // 1.5. Write optional birthday to member_birthdays for the birthday reminder system
    if (birthday) {
      const birthDate = birthday.replace('/', '-'); // Convert MM/DD to MM-DD
      
      // Ensure guild_settings has a row for this guild to satisfy references (FK constraint)
      await supabase.from('guild_settings').upsert({ guild_id: guildId }, { onConflict: 'guild_id' });

      const { error: bdayError } = await supabase.from('member_birthdays').upsert(
        {
          guild_id: guildId,
          user_id: userId,
          ign: ign || null,
          birth_date: birthDate,
        },
        { onConflict: 'guild_id,user_id' }
      );

      if (bdayError) {
        logger.error(`[VERIFICATION] Failed to write member_birthdays: ${bdayError.message}`);
      }
    }

    // 2. Fetch feature config for role IDs
    const featureConfig = await getFeatureConfig(guildId, 'gatekeeper');
    const config = featureConfig?.config || {};
    const entryRoleId = config.entry_role_id;
    const verifiedRoleId = config.verified_role_id;

    const member = interaction.member;

    // 3. Strip entry role
    if (entryRoleId && member.roles.cache.has(entryRoleId)) {
      await member.roles.remove(entryRoleId);
    }

    // 4. Grant verified role
    if (verifiedRoleId) {
      await member.roles.add(verifiedRoleId);
    }

    // 5. Sync nickname
    try {
      await member.setNickname(indianName.substring(0, 32));
    } catch {
      // Bot may lack permission to change owner's nickname — non-fatal
      logger.warn(`[VERIFICATION] Could not set nickname for ${interaction.user.tag}`);
    }

    // 6. Record member invite for recruitment badge attribution (Option 3 Hybrid)
    let finalInviterId = inviterId;
    try {
      const { recordMemberInvite, getTrackedMemberInviter } = require('../gaming/recruitment');
      if (!finalInviterId) {
        finalInviterId = getTrackedMemberInviter(guildId, userId);
      }
      if (finalInviterId && finalInviterId !== userId) {
        await recordMemberInvite(interaction.guild, finalInviterId, member);
        logger.info(`[VERIFICATION] Attributed recruitment invite: ${finalInviterId} -> ${userId}`);
      }
    } catch (invErr) {
      logger.error('[VERIFICATION] Error recording recruitment invite:', invErr.message);
    }

    // 7. Clean up pending state
    pendingVerifications.delete(userId);

    // 8. Log event
    await logBotEvent(guildId, 'verification', userId, { indianName, gameBranch, discoverySource, inviterId: finalInviterId });

    // 8.5. Send verification details to log channel
    const logChannelId = config.log_channel_id;
    if (logChannelId) {
      try {
        const logChannel = await interaction.guild.channels.fetch(logChannelId).catch(() => null);
        if (logChannel && logChannel.isTextBased()) {
          const logEmbed = new EmbedBuilder()
            .setColor(0x8B5CF6)
            .setTitle('📥 Member Verified')
            .setDescription(`Member <@${userId}> has successfully verified!`)
            .addFields(
              { name: '👤 Discord Nickname', value: indianName, inline: true },
              { name: '🎂 Birthday', value: birthday || 'Not provided', inline: true },
              { name: '🌿 Primary Game Branch', value: gameBranch, inline: true },
              { name: '🔍 Discovery Source', value: discoverySource || 'Not provided', inline: true },
              { name: '🤝 Invited By', value: finalInviterId ? `<@${finalInviterId}>` : 'Joined independently / Link', inline: true },
              { name: '🎮 In-Game Name(s) (IGN)', value: ign || 'Not provided', inline: false }
            )
            .setThumbnail(member.user.displayAvatarURL({ forceStatic: false }))
            .setFooter({ text: `ID: ${userId}` })
            .setTimestamp();

          await logChannel.send({ embeds: [logEmbed] });
        } else {
          logger.warn(`[VERIFICATION] Log channel ${logChannelId} not found or is not text-based.`);
        }
      } catch (logErr) {
        logger.error(`[VERIFICATION] Failed to send log to channel ${logChannelId}:`, logErr.message);
      }
    }

    // 8. Success response
    const successEmbed = new EmbedBuilder()
      .setColor(0x8B5CF6)
      .setTitle('✅ Verification Complete!')
      .setDescription(
        `Welcome to **Every Nation**, **${indianName}**! 🎉\n\nYou now have full access to the server. See you in the game branches!`
      )
      .addFields(
        { name: 'Game Branch', value: gameBranch, inline: true },
        { name: 'Joined Via', value: discoverySource, inline: true }
      )
      .setFooter({ text: 'Every Nation — ENOS System' })
      .setTimestamp();

    await interaction.editReply({ content: '', embeds: [successEmbed], components: [] });

  } catch (err) {
    logger.error('[VERIFICATION] Error completing verification:', err);
    pendingVerifications.delete(userId);
    await interaction.editReply({
      content: '❌ An error occurred during verification. Please try again or contact an admin.',
      components: [],
    });
  }
}

module.exports = {
  handleVerifyButton,
  handleVerifyModalSubmit,
  handleDiscoverySelect,
  handleInviterSelect,
  handleInviterSkip,
  handleGameBranchSelect,
  handleBirthMonthSelect,
  handleBirthDayGroupSelect,
  handleBirthDaySelect,
  handleBirthdayConfirm,
  handleBirthdaySkip,
  handleIGNAddClick,
  handleIGNModalSubmit,
  handleIGNNext,
};
