// Defaults shared by the app and the seed script (no server-only import here).
import { DEFAULT_OFFER_POLICY, type OfferPolicy } from "../lib/offer";

export interface HelplineSetting {
  phone: string; // E.164
  verified: boolean;
  hoursRu?: string;
  hoursKk?: string;
}
export interface CompanySetting {
  legalName: string;
  bin: string;
  foundedYear: number;
  legalAddress: string;
  email?: string;
  licenseInfo?: string;
  verified: boolean;
}
export interface CheckoutSetting {
  deliveryEnabled: boolean;
  deliveryTermsRu: string;
  deliveryTermsKk: string;
  maxLines: number;
  maxQtyPerLine: number;
  consentVersion: string;
}
export interface RetentionSetting {
  /** Completed and cancelled requests: contacts are removed this many days after the last change. */
  orderPiiDays: number;
  /**
   * Unfinished requests (new, processing, confirmed, ready): after this many days without changes they are cancelled
   * and anonymised. null = no term approved yet: such requests keep their contacts (shown as a risk on the dashboard).
   * The term is a decision for SALAMAT (docs/privacy/retention.md), not a technical default.
   */
  activeOrderDays: number | null;
}

/**
 * "Help with the order" button (cart, checkout, order pages). The phone of the order help line is added here by SALAMAT
 * in the admin panel (Настройки → «Помощь с заказом»). Until then (null) the site says "the number will be available
 * soon" and shows no call button: no number is invented.
 */
export interface OrderHelpSetting {
  phone: string | null; // E.164
  hoursRu?: string;
  hoursKk?: string;
  hoursEn?: string;
}

export interface Settings {
  helpline: HelplineSetting;
  company: CompanySetting;
  offerPolicy: OfferPolicy;
  checkout: CheckoutSetting;
  retention: RetentionSetting;
  orderHelp: OrderHelpSetting;
}

/** Defaults are the values found on salamatfarmacia.kz (14.11.2026); all marked unverified. */
export const DEFAULT_SETTINGS: Settings = {
  helpline: { phone: "+77016727627", verified: false },
  company: {
    legalName: "ТОО «SALAMAT FARMACIA»",
    bin: "160340015018",
    foundedYear: 2016,
    legalAddress: "г. Астана, район Сарайшык, ул. Р. Кошкарбаева, д. 56, н.п. 3",
    verified: false,
  },
  offerPolicy: DEFAULT_OFFER_POLICY,
  checkout: {
    deliveryEnabled: false,
    deliveryTermsRu: "",
    deliveryTermsKk: "",
    maxLines: 30,
    maxQtyPerLine: 10,
    consentVersion: "privacy-draft-2026-11-14",
  },
  retention: { orderPiiDays: 180, activeOrderDays: null },
  orderHelp: { phone: null },
};

