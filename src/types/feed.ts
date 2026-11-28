export interface Feed {
  id: string;
  title: string;
  url: string;
  tags: string[];
  titleFilter?: string | null;
  rating?: 1 | -1 | null;
  _count: {
    items: number;
  };
}
