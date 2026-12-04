import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

export interface ModalTextFieldSpec {
  readonly customId: string;
  readonly label: string;
  readonly description?: string;
  readonly style: 'short' | 'paragraph';
  readonly placeholder?: string;
  readonly value?: string;
  readonly required?: boolean;
  readonly maxLength?: number;
  readonly minLength?: number;
}

/**
 * Create a Discord ModalBuilder using modern LabelBuilder + TextInputBuilder components.
 */
export function buildTextModal(input: {
  readonly customId: string;
  readonly title: string;
  readonly fields: readonly ModalTextFieldSpec[];
}): ModalBuilder {
  if (input.fields.length === 0 || input.fields.length > 5) {
    throw new Error(`Discord modals support 1 to 5 fields (received ${input.fields.length}).`);
  }

  const modal = new ModalBuilder().setCustomId(input.customId).setTitle(input.title);

  const labels = input.fields.map((field) => {
    const textInput = new TextInputBuilder()
      .setCustomId(field.customId)
      .setStyle(field.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short);

    if (field.placeholder) {
      textInput.setPlaceholder(field.placeholder);
    }
    if (field.value !== undefined && field.value.length > 0) {
      textInput.setValue(field.value);
    }
    if (field.required !== undefined) {
      textInput.setRequired(field.required);
    }
    if (field.maxLength !== undefined) {
      textInput.setMaxLength(field.maxLength);
    }
    if (field.minLength !== undefined) {
      textInput.setMinLength(field.minLength);
    }

    const label = new LabelBuilder()
      .setLabel(field.label)
      .setTextInputComponent(textInput);

    if (field.description) {
      label.setDescription(field.description);
    }

    return label;
  });

  modal.addLabelComponents(...labels);
  return modal;
}
