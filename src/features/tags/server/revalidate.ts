import { revalidatePath } from 'next/cache';

/** Every page that shows tag names, colors or the pickers they appear in. */
export function revalidateTagPages() {
  revalidatePath('/settings');
  revalidatePath('/calendar', 'layout');
  revalidatePath('/weekly', 'layout');
  revalidatePath('/tasks', 'layout');
  revalidatePath('/stats', 'layout');
}
