import {
  MAX_CUSTOM_INSTRUCTIONS,
  getCustomInstructions,
  saveCustomInstructions,
} from "./provider.ts";

const limit = MAX_CUSTOM_INSTRUCTIONS.toLocaleString("en");

/** Enough of the text to recognize it, on one line. */
function excerpt(text: string): string {
  const characters = [...text.replace(/\s+/g, " ")];
  return characters.length > 60
    ? `${characters.slice(0, 60).join("").trimEnd()}…`
    : characters.join("");
}

/** The Custom instructions field: the text it shows and the text requests use. */
export class CustomInstructionsField {
  text = $state(getCustomInstructions());
  result = $state<ReturnType<typeof saveCustomInstructions>>("saved");
  #inUse = $state(getCustomInstructions());
  #before = getCustomInstructions();

  /** The field got focus: a refused edit goes back to what is in use now. */
  startEdit() {
    this.#before = this.#inUse;
  }

  /** Save what was typed or pasted. False when it was refused. */
  edit(text: string): boolean {
    this.text = text;
    this.result = saveCustomInstructions(text, this.#before);
    this.#inUse = getCustomInstructions();
    return this.result === "saved";
  }

  get count(): string {
    return `${this.text.trim().length.toLocaleString("en")} of ${limit} characters`;
  }

  get hint(): string {
    if (this.result === "saved")
      return "Sent with every message, whichever AI service you use. Short instructions work best, especially with small models. Leave empty for none.";
    const inUse = this.#inUse
      ? `Your earlier instructions are still used: “${excerpt(this.#inUse)}”`
      : "No custom instructions are used.";
    return this.result === "too-long"
      ? `Too long, so this isn't saved. ${inUse} Shorten it to ${limit} characters before you close Settings, or this text is lost.`
      : `This couldn't be saved on this device. ${inUse} Copy it before you close Settings, or this text is lost.`;
  }
}
