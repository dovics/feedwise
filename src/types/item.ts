export interface Item {
  id: string;
  title: string;
  link: string;
  description: string;
  pubDate: string;
  read: boolean;
  priorityScore?: number;
  rating?: 1 | -1 | null;
  feed: {
    id: string;
    title: string;
    tags?: string[];
  };
}
