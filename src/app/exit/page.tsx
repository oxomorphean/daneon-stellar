import { Workspace } from "@/components/Workspace";
import { workspaceOptions } from "@/app/options";

export const dynamic = "force-dynamic";

export default function ExitCheck() {
  return <Workspace {...workspaceOptions()}/>;
}
