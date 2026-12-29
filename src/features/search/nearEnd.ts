/** Whether a results list is scrolled far enough to load more. */
export const nearEnd = (el: HTMLElement) => el.scrollTop + el.clientHeight >= el.scrollHeight - 48;
