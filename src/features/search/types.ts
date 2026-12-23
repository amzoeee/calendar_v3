export interface EventMatch {
  id: number;
  title: string;
  description: string | null;
  startDatetime: string;
  endDatetime: string;
  tag: string | null;
}

export interface TagMatch {
  name: string;
  color: string;
  /** Events with the tag or one of its subtags. */
  count: number;
}

export interface SearchPage {
  events: EventMatch[];
  tags: TagMatch[];
  hasMore: boolean;
}

/** What search needs from a tag to color its events. */
export interface SearchTag {
  id: number;
  name: string;
  color: string;
  parentId: number | null;
}
