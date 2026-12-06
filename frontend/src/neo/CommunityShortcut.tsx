import { Link } from "../router";
import { useLanguage } from "../i18n/LanguageContext";
import NeoIcon from "./NeoIcon";
import "./communityLinks.css";

export default function CommunityShortcut({ board }: { board: "kr" | "global" | "property" }) {
  const { lang } = useLanguage();
  // Stock maps say just "커뮤니티" (12-06): the board follows the map, the full name is in the tooltip.
  const full = lang === "ko" ? ({ kr: "국내 증시", global: "해외 증시", property: "부동산" })[board] + " 커뮤니티" : ({ kr: "Korea", global: "Global", property: "Property" })[board] + " community";
  const label = board === "property" ? full : lang === "ko" ? "커뮤니티" : "Community";
  return <Link className="ng-community-shortcut" to={`/community/${board}`} title={full} aria-label={full}><NeoIcon name="news" /><span>{label}</span><span className="ng-research-new" aria-label={lang === "ko" ? "신규" : "New"}>N</span><b aria-hidden="true">↗</b></Link>;
}
