import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { useHubOwner } from "../onHub";
import { failToast } from "../phoneNow/phoneParts";
import { saveRepoOrder, useHubHome } from "../phoneRepos/phoneReposData";
import { useReleaseFlag } from "../releaseFlags";
import { REPO_ORDER_FLAG } from "./repoAgentCards.logic";

/**
 * Fleet fork: "All repos", one row per repo, each with a handle that drags it into place (or
 * Space, the arrow keys, Space). The order is the hub's, so every other list of repos follows it.
 */
export function RepoOrderList(props: {
  /** Every repo, in the order shown. */
  readonly apps: ReadonlyArray<string>;
  readonly label: string;
  readonly className?: string;
  /** A repo's row; `handle` goes at its start (null when the order can't be changed here). */
  readonly renderRow: (app: string, handle: ReactNode) => ReactNode;
}) {
  const flagged = useReleaseFlag(REPO_ORDER_FLAG);
  const owner = useHubOwner();
  if (!flagged || !owner)
    return (
      <ul aria-label={props.label} className={cn("flex flex-col", props.className)}>
        {props.apps.map((app) => (
          <li key={app}>{props.renderRow(app, null)}</li>
        ))}
      </ul>
    );
  return <DragList {...props} />;
}

function DragList(props: Parameters<typeof RepoOrderList>[0]) {
  const ordered = useHubHome().ordered === true;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const save = (apps: ReadonlyArray<string>) => void saveRepoOrder(apps).catch(failToast);
  const onDragEnd = (event: DragEndEvent) => {
    const from = props.apps.indexOf(String(event.active.id));
    const to = event.over ? props.apps.indexOf(String(event.over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    save(arrayMove([...props.apps], from, to));
  };
  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={[...props.apps]} strategy={verticalListSortingStrategy}>
          <ul aria-label={props.label} className={cn("flex flex-col", props.className)}>
            {props.apps.map((app) => (
              <DragRow key={app} app={app} renderRow={props.renderRow} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {ordered ? (
        <div className="pt-1">
          <Button size="xs" variant="ghost" onClick={() => save([])}>
            Back to A to Z
          </Button>
        </div>
      ) : null}
    </>
  );
}

function DragRow(props: {
  readonly app: string;
  readonly renderRow: (app: string, handle: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.app,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "relative z-10 rounded-md bg-background shadow-sm")}
    >
      {props.renderRow(
        props.app,
        <button
          type="button"
          aria-label={`Drag ${props.app} to sort`}
          className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/60 hover:text-foreground in-data-[fleet-touch]:size-10"
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon className="size-3" />
        </button>,
      )}
    </li>
  );
}
