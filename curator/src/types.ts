export interface Message {
  ts: string;
  user: string;
  name: string;
  text: string;
  avatar: string;
  media: string[];
  reactions: Record<string, number>;
  permalink?: string;
  shared_to_channel?: boolean;
}
export interface Post extends Message {
  day: string;
  omegaluls: number;
  charlies: number;
  total_reactions: number;
  replies: Message[];
}
export interface ChannelEvent extends Post {
  event_type: string;
}
export interface Archive {
  posts: Post[];
  events: ChannelEvent[];
  assets: Record<string, { url: string; mime: string; name: string }>;
  timezone: string;
  period: string[];
}
export interface Group {
  id: string;
  name: string;
  posts: string[];
}
export interface GroupState {
  revision: number;
  groups: Group[];
}
export interface Filters {
  search: string;
  user: string;
  start: string;
  end: string;
  timeStart: string;
  timeEnd: string;
  omega: string;
  charlie: string;
  reaction: string;
  media: string;
  tags: string;
  sort: string;
}
