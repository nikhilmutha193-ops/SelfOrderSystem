import { FilterQuery } from "mongoose";

import InstagramConnection, { IInstagramConnection } from "../../models/InstagramConnection";
import InstagramFeed, { IInstagramFeed } from "../../models/InstagramFeed";
import InstagramReel, { IInstagramReel } from "../../models/InstagramReel";

export class InstagramRepository {
  constructor(readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  getFeed() {
    return InstagramFeed.findOne(this.scoped<IInstagramFeed>()).lean();
  }

  saveFeed(data: Partial<IInstagramFeed>) {
    return InstagramFeed.findOneAndUpdate(
      this.scoped<IInstagramFeed>(),
      { $set: data, $setOnInsert: { restaurantId: this.restaurantId } },
      { upsert: true, new: true }
    ).lean();
  }

  getConnection() {
    return InstagramConnection.findOne(this.scoped<IInstagramConnection>()).lean();
  }

  saveConnection(data: Partial<IInstagramConnection>) {
    return InstagramConnection.findOneAndUpdate(
      this.scoped<IInstagramConnection>(),
      { $set: data, $setOnInsert: { restaurantId: this.restaurantId } },
      { upsert: true, new: true }
    ).lean();
  }

  async deleteConnection() {
    await InstagramConnection.deleteOne(this.scoped<IInstagramConnection>());
  }

  /**
   * Takes the turn to fetch: succeeds only for whoever sees the same last attempt as the one read, so two requests (or
   * two servers) landing together fetch once.
   */
  async claimAttempt(previous: Date | null, now: Date) {
    return InstagramFeed.findOneAndUpdate(
      this.scoped<IInstagramFeed>({ lastAttemptAt: previous }),
      { $set: { lastAttemptAt: now } },
      { new: true }
    ).lean();
  }

  /**
   * Newest first. A reel whose date is not known (SerpApi gives none) counts from when it was found, and reels found
   * together keep the order they were found in. The list is small (the newest 24 are kept), so it is sorted here.
   */
  async listReels() {
    const reels = await InstagramReel.find(this.scoped<IInstagramReel>()).lean();
    return reels.sort((a, b) => {
      const at = (r: typeof a) => (r.postedAt ?? r.createdAt).getTime();
      return at(b) - at(a) || String(b._id).localeCompare(String(a._id));
    });
  }

  async visibleReels(limit: number) {
    return (await this.listReels()).filter((r) => !r.hidden).slice(0, limit);
  }

  findByShortcode(shortcode: string) {
    return InstagramReel.findOne(this.scoped<IInstagramReel>({ shortcode }));
  }

  findReel(id: string) {
    return InstagramReel.findOne(this.scoped<IInstagramReel>({ _id: id }));
  }

  createReel(data: Partial<IInstagramReel>) {
    return InstagramReel.create({ ...data, restaurantId: this.restaurantId });
  }

  async deleteReels(ids: IInstagramReel["_id"][]) {
    await InstagramReel.deleteMany(this.scoped<IInstagramReel>({ _id: { $in: ids } }));
  }
}
