/**
 * What a WhatsApp test answers when Meta refuses the recipient. Built here so Hide can put `••••••` in the number's
 * place: the number is worded as it is stored, in any format, so it can't be found in the text afterwards.
 */
export function recipientNotAllowedMessage(recipient: string): string {
  return `${recipient} isn't on your test recipient list. In Meta's WhatsApp dev console go to To → Manage phone number list, add the number, then enter the WhatsApp OTP Meta sends before retrying.`;
}
