// /claude and its follow-ups. The answer is only shown to the person who
// asked, and Discord doesn't let anyone reply to such a message, so it
// carries a Reply button instead: it opens a form for the next message (and
// any images or PDFs), which continues the same conversation, privately too.

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { MAX_FILES, checkFiles, downloadFiles } = require('./claude-files');
const { claudeAnswerParts, claudeFailureText, claudeOffText } = require('./reply');

const REPLY_BUTTON_PREFIX = 'claude-reply:';
const REPLY_MODAL_PREFIX = 'claude-reply-form:';
const FILE_OPTIONS = ['file', 'file2', 'file3', 'file4'];

/** /claude's options: what to ask, and up to four images or PDFs. */
function addClaudeOptions(command) {
  command.addStringOption((option) =>
    option.setName('ask').setDescription('like: move my essay to friday and add gym every mon 7am').setRequired(true).setMaxLength(2000),
  );
  for (const name of FILE_OPTIONS) {
    command.addAttachmentOption((option) => option.setName(name).setDescription('an image or PDF for Claude to read'));
  }
  return command;
}

const replyRow = (conversationId) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${REPLY_BUTTON_PREFIX}${conversationId}`).setLabel('Reply').setStyle(ButtonStyle.Secondary),
  );

function createClaudeInteractions({ api, config, appFailure, requestPinSync }) {
  /**
   * Asks Claude and edits the deferred, private reply with the answer, a
   * Reply button under its last part. `conversationId` continues that one.
   */
  async function answer(interaction, { text, attachments, conversationId = null }) {
    const checked = checkFiles(attachments);
    if (!checked.ok) return interaction.editReply(checked.why);
    let files;
    try {
      files = await downloadFiles(checked.files);
    } catch (error) {
      return interaction.editReply(`${error.message} :(`);
    }

    const result = await api.askClaude(interaction.user.id, { text, files, conversationId });
    if (!result.ok) {
      await interaction.editReply(
        result.error === 'claude_off'
          ? claudeOffText(result.reason, config.publicUrl)
          : result.error === 'claude_failed'
            ? claudeFailureText(result)
            : appFailure(result),
      );
      // A failure part-way can still have changed tasks.
      if (result.error === 'claude_failed') requestPinSync();
      return;
    }
    const parts = claudeAnswerParts(result);
    const button = (i) => (result.conversationId && i === parts.length - 1 ? [replyRow(result.conversationId)] : []);
    await interaction.editReply({ content: parts[0], components: button(0) });
    for (let i = 1; i < parts.length; i++) {
      await interaction.followUp({ content: parts[i], components: button(i), flags: MessageFlags.Ephemeral });
    }
    requestPinSync();
  }

  // The deferred reply shows "thinking…" while Claude works, which can take a
  // minute when it calls several tools.
  const handleClaude = (interaction) =>
    answer(interaction, {
      text: interaction.options.getString('ask'),
      attachments: FILE_OPTIONS.map((name) => interaction.options.getAttachment(name)).filter(Boolean),
    });

  const isReplyButton = (interaction) => interaction.isButton() && interaction.customId.startsWith(REPLY_BUTTON_PREFIX);
  const isReplyForm = (interaction) => interaction.isModalSubmit() && interaction.customId.startsWith(REPLY_MODAL_PREFIX);

  /** The form for a follow-up. Only the asker sees the button, so only they can open it. */
  async function handleReplyButton(interaction) {
    const conversationId = interaction.customId.slice(REPLY_BUTTON_PREFIX.length);
    const modal = new ModalBuilder()
      .setCustomId(`${REPLY_MODAL_PREFIX}${conversationId}`)
      .setTitle('Reply to Claude')
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('Your reply')
          .setTextInputComponent(new TextInputBuilder().setCustomId('text').setStyle(TextInputStyle.Paragraph).setMaxLength(2000).setRequired(false)),
        new LabelBuilder()
          .setLabel('Images or PDFs')
          .setDescription(`up to ${MAX_FILES}, optional`)
          .setFileUploadComponent(new FileUploadBuilder().setCustomId('files').setMinValues(0).setMaxValues(MAX_FILES).setRequired(false)),
      );
    await interaction.showModal(modal);
  }

  async function handleReplyForm(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const text = interaction.fields.getTextInputValue('text').trim();
    const attachments = [...(interaction.fields.getUploadedFiles('files')?.values() ?? [])];
    if (!text && attachments.length === 0) return interaction.editReply('say something to Claude, or attach a file');
    const conversationId = Number(interaction.customId.slice(REPLY_MODAL_PREFIX.length));
    await answer(interaction, { text, attachments, conversationId });
  }

  return { handleClaude, handleReplyButton, handleReplyForm, isReplyButton, isReplyForm };
}

module.exports = { addClaudeOptions, createClaudeInteractions };
