export interface SettingsTag {
  id: number;
  name: string;
  color: string;
  isArchived: number;
  orderIndex: number;
  scope: string;
  parentId: number | null;
}
