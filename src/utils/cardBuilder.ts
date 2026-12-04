import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  FileBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { toDiscordMediaUrl } from '../services/mediaService.js';

export const INDRA_COLORS = {
  RED: 0xef4444,
  GOLD: 0xf59e0b,
  GREEN: 0x22c55e,
  BLURPLE: 0x5865f2,
  CYAN: 0x38bdf8,
  NEUTRAL: 0x2b2d31,
} as const;

export type CardButtonSpec =
  | {
      readonly label: string;
      readonly style: 'primary' | 'secondary' | 'success' | 'danger';
      readonly customId: string;
      readonly emoji?: string;
      readonly disabled?: boolean;
    }
  | {
      readonly label: string;
      readonly style: 'link';
      readonly url: string;
      readonly emoji?: string;
      readonly disabled?: boolean;
    };

export interface CardSelectOption {
  readonly label: string;
  readonly value: string;
  readonly description?: string;
  readonly emoji?: string;
  readonly default?: boolean;
}

export interface CardMediaItem {
  readonly url: string;
  readonly description?: string;
  readonly spoiler?: boolean;
}

export type CardBlock =
  | {
      readonly type: 'text';
      readonly content: string;
    }
  | {
      readonly type: 'section';
      readonly texts: readonly string[];
      readonly thumbnailUrl?: string;
      readonly thumbnailDescription?: string;
      readonly button?: CardButtonSpec;
    }
  | {
      readonly type: 'gallery';
      readonly items: readonly CardMediaItem[];
    }
  | {
      readonly type: 'file';
      readonly url: string;
      readonly spoiler?: boolean;
    }
  | {
      readonly type: 'divider';
      readonly spacing?: 'small' | 'large';
      readonly visible?: boolean;
    }
  | {
      readonly type: 'buttons';
      readonly buttons: readonly CardButtonSpec[];
    }
  | {
      readonly type: 'select';
      readonly customId: string;
      readonly placeholder?: string;
      readonly minValues?: number;
      readonly maxValues?: number;
      readonly options: readonly CardSelectOption[];
    };

export interface CardContainerSpec {
  readonly accentColor?: number;
  readonly spoiler?: boolean;
  readonly blocks: readonly CardBlock[];
}

export interface CardMessageSpec {
  readonly pingText?: string;
  readonly containers: readonly CardContainerSpec[];
  readonly footerButtons?: readonly (readonly CardButtonSpec[])[];
}

export type TopLevelV2Component =
  | TextDisplayBuilder
  | ContainerBuilder
  | ActionRowBuilder<MessageActionRowComponentBuilder>;

export interface ComponentsV2Payload {
  readonly flags: MessageFlags.IsComponentsV2;
  readonly components: TopLevelV2Component[];
}

const INTERACTIVE_BUTTON_STYLES = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
} as const;

/**
 * Build a Discord ButtonBuilder from a declarative button specification.
 */
export function buildButton(spec: CardButtonSpec): ButtonBuilder {
  const button = new ButtonBuilder().setLabel(spec.label);

  if (spec.style === 'link') {
    button.setStyle(ButtonStyle.Link).setURL(spec.url);
  } else {
    button.setStyle(INTERACTIVE_BUTTON_STYLES[spec.style]).setCustomId(spec.customId);
  }

  if (spec.emoji) {
    button.setEmoji(spec.emoji);
  }
  if (spec.disabled !== undefined) {
    button.setDisabled(spec.disabled);
  }

  return button;
}

function buildButtonRow(buttons: readonly CardButtonSpec[]): ActionRowBuilder<ButtonBuilder> {
  if (buttons.length === 0 || buttons.length > 5) {
    throw new Error(`Discord button row must contain 1 to 5 buttons (received ${buttons.length}).`);
  }
  return new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons.map(buildButton));
}

function buildSelectRow(
  block: Extract<CardBlock, { type: 'select' }>,
): ActionRowBuilder<StringSelectMenuBuilder> {
  if (block.options.length === 0 || block.options.length > 25) {
    throw new Error(
      `Discord select menu must contain 1 to 25 options (received ${block.options.length}).`,
    );
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(block.customId)
    .addOptions(
      block.options.map((opt) => {
        const option = new StringSelectMenuOptionBuilder()
          .setLabel(opt.label)
          .setValue(opt.value);
        if (opt.description) {
          option.setDescription(opt.description);
        }
        if (opt.emoji) {
          option.setEmoji(opt.emoji);
        }
        if (opt.default !== undefined) {
          option.setDefault(opt.default);
        }
        return option;
      }),
    );

  if (block.placeholder) {
    menu.setPlaceholder(block.placeholder);
  }
  if (block.minValues !== undefined) {
    menu.setMinValues(block.minValues);
  }
  if (block.maxValues !== undefined) {
    menu.setMaxValues(block.maxValues);
  }

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

function appendBlockToContainer(container: ContainerBuilder, block: CardBlock): void {
  switch (block.type) {
    case 'text': {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(block.content));
      return;
    }
    case 'section': {
      if (block.texts.length === 0 || block.texts.length > 3) {
        throw new Error(
          `Discord SectionBuilder requires 1 to 3 text displays (received ${block.texts.length}).`,
        );
      }
      const section = new SectionBuilder().addTextDisplayComponents(
        ...block.texts.map((text) => new TextDisplayBuilder().setContent(text)),
      );
      if (block.thumbnailUrl) {
        const thumbUrl = toDiscordMediaUrl(block.thumbnailUrl) ?? block.thumbnailUrl;
        const thumb = new ThumbnailBuilder().setURL(thumbUrl);
        if (block.thumbnailDescription) {
          thumb.setDescription(block.thumbnailDescription);
        }
        section.setThumbnailAccessory(thumb);
      } else if (block.button) {
        section.setButtonAccessory(buildButton(block.button));
      } else {
        throw new Error('Discord SectionBuilder requires either a thumbnailUrl or a button accessory.');
      }
      container.addSectionComponents(section);
      return;
    }
    case 'gallery': {
      if (block.items.length === 0 || block.items.length > 10) {
        throw new Error(
          `Discord MediaGalleryBuilder requires 1 to 10 items (received ${block.items.length}).`,
        );
      }
      const gallery = new MediaGalleryBuilder().addItems(
        ...block.items.map((entry) => {
          const itemUrl = toDiscordMediaUrl(entry.url) ?? entry.url;
          const item = new MediaGalleryItemBuilder().setURL(itemUrl);
          if (entry.description) {
            item.setDescription(entry.description);
          }
          if (entry.spoiler !== undefined) {
            item.setSpoiler(entry.spoiler);
          }
          return item;
        }),
      );
      container.addMediaGalleryComponents(gallery);
      return;
    }
    case 'file': {
      const fileUrl = toDiscordMediaUrl(block.url) ?? block.url;
      const file = new FileBuilder().setURL(fileUrl);
      if (block.spoiler !== undefined) {
        file.setSpoiler(block.spoiler);
      }
      container.addFileComponents(file);
      return;
    }
    case 'divider': {
      const separator = new SeparatorBuilder()
        .setDivider(block.visible ?? true)
        .setSpacing(
          block.spacing === 'large' ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small,
        );
      container.addSeparatorComponents(separator);
      return;
    }
    case 'buttons': {
      container.addActionRowComponents(buildButtonRow(block.buttons));
      return;
    }
    case 'select': {
      container.addActionRowComponents(buildSelectRow(block));
      return;
    }
  }
}

/**
 * Convert a declarative CardMessageSpec into a Discord Components V2 message payload.
 */
export function buildComponentsV2Message(spec: CardMessageSpec): ComponentsV2Payload {
  const components: TopLevelV2Component[] = [];

  if (spec.pingText && spec.pingText.trim().length > 0) {
    components.push(new TextDisplayBuilder().setContent(spec.pingText));
  }

  for (const containerSpec of spec.containers) {
    const container = new ContainerBuilder();
    if (containerSpec.accentColor !== undefined) {
      container.setAccentColor(containerSpec.accentColor);
    }
    if (containerSpec.spoiler !== undefined) {
      container.setSpoiler(containerSpec.spoiler);
    }
    for (const block of containerSpec.blocks) {
      appendBlockToContainer(container, block);
    }
    components.push(container);
  }

  if (spec.footerButtons) {
    for (const row of spec.footerButtons) {
      components.push(buildButtonRow(row) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);
    }
  }

  if (components.length === 0) {
    throw new Error('Components V2 message must include at least one container, text display, or action row.');
  }

  return {
    flags: MessageFlags.IsComponentsV2,
    components,
  };
}
