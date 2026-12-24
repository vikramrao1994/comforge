/** Text to the clipboard, with its outcome said once. Copying is all it does: nothing is started. */
import { useFeedback } from "./feedback.ts";

export async function copyText(text: string, what: string, detail: string): Promise<boolean> {
  const feedback = useFeedback();
  try {
    await navigator.clipboard.writeText(text);
    feedback.notify({ key: `copy:${what}`, tone: "ok", title: `${what} copied`, detail });
    return true;
  } catch {
    feedback.notify({
      key: `copy:${what}`,
      tone: "error",
      title: `${what} could not be copied`,
      detail: "The system refused the clipboard. Select the text and copy it yourself.",
    });
    return false;
  }
}
