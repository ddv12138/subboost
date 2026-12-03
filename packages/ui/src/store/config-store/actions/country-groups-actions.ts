/**
 * 国家分组设置动作：总开关与按国家勾选/取消。
 *
 * 勾选与取消都经过 `planCountryGroupSelection`，后续规则引用需求可以在调用时注入
 * `removalGuard` 阻止取消勾选，界面与状态层不需要再改。
 */

import { normalizeCountryGroupsConfig } from "@subboost/core/country-groups";
import type { ConfigActions } from "../definitions";
import { planCountryGroupSelection } from "../country-groups";
import type { GetState, SetAndGenerateConfig } from "../store-types";

type CountryGroupsActions = Pick<
  ConfigActions,
  "setCountryGroupsEnabled" | "setCountryGroupCountry"
>;

export function createCountryGroupsActions(
  _set: unknown,
  get: GetState,
  setAndGenerateConfig: SetAndGenerateConfig
): CountryGroupsActions {
  return {
    setCountryGroupsEnabled: (enabled: boolean) => {
      setAndGenerateConfig((state) => ({
        countryGroups: { ...normalizeCountryGroupsConfig(state.countryGroups), enabled: Boolean(enabled) },
      }));
    },

    setCountryGroupCountry: (country: string, selected: boolean, options = {}) => {
      const outcome = planCountryGroupSelection(get().countryGroups, country, selected, options);
      if (outcome.ok && outcome.changed) {
        setAndGenerateConfig(() => ({ countryGroups: outcome.config }));
      }
      return outcome;
    },
  };
}
