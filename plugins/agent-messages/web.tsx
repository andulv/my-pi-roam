import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { messages, sentCard } from "./sent-row.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	sentCard(self);
});
