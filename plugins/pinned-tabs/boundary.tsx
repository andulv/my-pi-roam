// The pinned panes are drawn from inside the sidebar, the one part of the Coding app that stays for its whole life. A
// view that throws must not take the sidebar with it.
import { Button, EmptyState } from "@earendil-works/elanor-react";
import { reportError } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { Component, type ReactNode, Suspense } from "react";
import { messages } from "./messages.ts";

type Props = {
	readonly what: string;
	readonly failed: (again: () => void) => ReactNode;
	readonly children: ReactNode;
};

export class Boundary extends Component<Props, { readonly failed: boolean }> {
	override state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	override componentDidCatch(error: unknown) {
		reportError(`pinned tabs: ${this.props.what} failed`, error);
	}
	override render() {
		if (this.state.failed) return this.props.failed(() => this.setState({ failed: false }));
		return <Suspense fallback={null}>{this.props.children}</Suspense>;
	}
}

export function PaneBoundary({ children }: { readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	return (
		<Boundary
			what="a pinned pane"
			failed={(again) => (
				<EmptyState.Root role="alert">
					<EmptyState.Body>
						<EmptyState.Copy>
							<EmptyState.Description>{t("failed")}</EmptyState.Description>
						</EmptyState.Copy>
						<EmptyState.Actions>
							<Button hierarchy="secondary" onClick={again}>
								{t("retry")}
							</Button>
						</EmptyState.Actions>
					</EmptyState.Body>
				</EmptyState.Root>
			)}
		>
			{children}
		</Boundary>
	);
}
