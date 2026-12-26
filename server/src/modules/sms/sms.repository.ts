import { FilterQuery } from "mongoose";

import SmsTemplate, { ISmsTemplate } from "../../models/SmsTemplate";

/** The saved campaign templates (the only layer of the sms module that touches them). */
export class SmsRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped(filter: FilterQuery<ISmsTemplate> = {}): FilterQuery<ISmsTemplate> {
    return { ...filter, restaurantId: this.restaurantId };
  }

  listTemplates() {
    return SmsTemplate.find(this.scoped()).sort({ createdAt: -1 }).lean();
  }

  createTemplate(data: { name: string; message: string }) {
    return SmsTemplate.create({ ...data, restaurantId: this.restaurantId });
  }

  updateTemplate(id: string, data: { name: string; message: string }) {
    return SmsTemplate.findOneAndUpdate(this.scoped({ _id: id }), { $set: data }, { new: true });
  }

  deleteTemplate(id: string) {
    return SmsTemplate.findOneAndDelete(this.scoped({ _id: id }));
  }
}
