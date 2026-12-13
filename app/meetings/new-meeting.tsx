"use client"

import * as React from "react"
import { toast } from "sonner"

import { FormDialog } from "@/components/form-dialog"
import type { Member } from "@/components/member-combobox"
import {
  RoomStrip,
  RoomStripAxis,
  RoomStripLegend,
} from "@/components/room-strip"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { openRooms, type Slot } from "@/lib/rooms/availability"
import {
  DURATION_PRESETS,
  ONLINE_AHEAD_DAYS,
  ONLINE_MAX_MINUTES,
  SLOT_MINUTES,
  addDays,
  nextSlotInTaipei,
  clock,
  dayLabel,
  endAfter,
} from "@/lib/rooms/time"

import {
  MeetingFields,
  emptyMeeting,
  meetingInput,
  type MeetingValue,
  type RoomGroup,
} from "./meeting-fields"
import { bookMeetingAction, loadAvailability } from "./rooms-actions"

const DAYS = 14

type Day = { date: string; slots: Slot[] }
type People = (Member & { username: string | null })[]

// 新增會議: two weeks of department rooms, read live when it opens. Press a
// cell to fill in the meeting from there, once or every week. The 只開線上
// tab skips the rooms: any day up to 90 ahead, any half hour of the day.
export function NewMeeting({
  today,
  groups,
  members,
}: {
  today: string
  groups: RoomGroup[]
  members: People
}) {
  const [open, setOpen] = React.useState(false)
  const [days, setDays] = React.useState<Day[] | string | null>(null)
  const [picked, setPicked] = React.useState<Picked | null>(null)

  const load = React.useCallback(() => {
    setDays(null)
    void loadAvailability(today, DAYS).then(({ result, error }) =>
      setDays(
        error ??
          result!.days.map((day) => ({
            date: day.date,
            slots: "slots" in day ? day.slots : [],
          }))
      )
    )
  }, [today])

  return (
    <>
      <Button
        onClick={() => {
          setOpen(true)
          load()
        }}
      >
        新增會議
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>新增會議</DialogTitle>
          </DialogHeader>
          <Tabs defaultValue="room">
            <TabsList>
              <TabsTrigger value="room">借教室</TabsTrigger>
              <TabsTrigger value="online">只開線上</TabsTrigger>
            </TabsList>
            <TabsContent value="room" className="pt-4">
              {days === null ? (
                <p className="text-muted-foreground">正在讀系上借用系統…</p>
              ) : typeof days === "string" ? (
                <p className="text-destructive">讀不到系上借用系統：{days}</p>
              ) : (
                <div className="flex flex-col gap-4">
                  <RoomStripLegend />
                  <div className="flex flex-col gap-2">
                    {days.map((day) => (
                      <RoomStrip
                        key={day.date}
                        label={dayLabel(day.date)}
                        slots={day.slots}
                        onPick={(index) => {
                          setOpen(false)
                          setPicked({
                            date: day.date,
                            start: day.slots[index].start,
                            left: (day.slots.length - index) * SLOT_MINUTES,
                            slots: day.slots,
                          })
                        }}
                      />
                    ))}
                  </div>
                  <RoomStripAxis />
                </div>
              )}
            </TabsContent>
            <TabsContent value="online" className="pt-4">
              <OnlinePicker
                today={today}
                onPick={(next) => {
                  setOpen(false)
                  setPicked(next)
                }}
              />
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
      {picked && (
        <MeetingDialog
          key={`${picked.date}-${picked.start}-${picked.slots ? "room" : "online"}`}
          picked={picked}
          groups={groups}
          members={members}
          onClose={() => setPicked(null)}
        />
      )}
    </>
  )
}

/** Where a meeting starts and how long it may run; slots only when it may
 * take a department room. */
type Picked = {
  date: string
  start: string
  left: number
  slots: Slot[] | null
}

const halfHours = Array.from({ length: 48 }, (_, i) => clock(i * SLOT_MINUTES))

// A day and a start for a meeting with no room: today to 90 days ahead,
// any half hour; it may run until midnight.
function OnlinePicker({
  today,
  onPick,
}: {
  today: string
  onPick: (picked: Picked) => void
}) {
  // Opens on the nearest half hour still ahead.
  const [next] = React.useState(nextSlotInTaipei)
  const [date, setDate] = React.useState(next.date)
  const [start, setStart] = React.useState(next.start)
  const last = addDays(today, ONLINE_AHEAD_DAYS)
  const valid = date >= today && date <= last
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="online-date">日期</Label>
        <Input
          id="online-date"
          type="date"
          min={today}
          max={last}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="online-start">開始</Label>
        <Select
          value={start}
          onValueChange={(next) => setStart(String(next))}
          items={halfHours.map((t) => ({ value: t, label: t }))}
        >
          <SelectTrigger id="online-start" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {halfHours.map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="text-muted-foreground">
        線上會議在 meet.winlab.tw 開，會錄影並自動做逐字稿與會議紀錄
      </p>
      <div className="flex justify-end">
        <Button
          disabled={!valid}
          onClick={() =>
            onPick({
              date,
              start,
              left: Math.min(
                ONLINE_MAX_MINUTES,
                24 * 60 - halfHours.indexOf(start) * SLOT_MINUTES
              ),
              slots: null,
            })
          }
        >
          下一步
        </Button>
      </div>
    </div>
  )
}

const MEET_ROOM_KEY = "meetings.meet-room"

// The member's last choice of a meet room for a room booking, kept on this
// device; on until they turn it off once. The dialog opens only on a
// click, never in the server render, so it can read storage at once.
function useMeetRoomChoice() {
  const [on, setOn] = React.useState(
    () =>
      typeof localStorage === "undefined" ||
      localStorage.getItem(MEET_ROOM_KEY) !== "off"
  )
  const set = (next: boolean) => {
    setOn(next)
    localStorage.setItem(MEET_ROOM_KEY, next ? "on" : "off")
  }
  return [on, set] as const
}

function MeetingDialog({
  picked,
  groups,
  members,
  onClose,
}: {
  picked: Picked
  groups: RoomGroup[]
  members: People
  onClose: () => void
}) {
  const { date, start, left, slots } = picked
  const onlineOnly = slots === null
  const [minutes, setMinutes] = React.useState(Math.min(60, left))
  const [online, setOnline] = React.useState(onlineOnly)
  const [meetRoom, setMeetRoom] = useMeetRoomChoice()
  const [allowPaid, setAllowPaid] = React.useState(false)
  // 0 once; 1 every week; 2 every other week.
  const [repeat, setRepeat] = React.useState(0)
  const [meeting, setMeeting] = React.useState<MeetingValue>(emptyMeeting)
  const end = endAfter(start, minutes)!
  const rooms = slots ? openRooms(slots, start, end) : []
  // The member's pick while it stays open; else the best one, as before.
  const [chosen, setChosen] = React.useState<string | null>(null)
  const room = rooms.find((open) => open.room === chosen) ?? rooms[0] ?? null
  const presets = onlineOnly
    ? Array.from(
        { length: ONLINE_MAX_MINUTES / SLOT_MINUTES },
        (_, i) => (i + 1) * SLOT_MINUTES
      )
    : DURATION_PRESETS
  const durations = [
    ...new Set([...presets, minutes].filter((m) => m <= left)),
  ].sort((a, b) => a - b)

  async function submit() {
    if (!repeat && !online && !room) {
      toast.error("這段時間沒有教室從頭到尾都空著")
      throw new Error("no room")
    }
    if (!repeat && !online && room?.paid && !allowPaid) {
      toast.error("只剩付費教室，要借請打開「同意付費」")
      throw new Error("paid")
    }
    const { result, error } = await bookMeetingAction({
      date,
      start_time: start,
      end_time: end,
      online_only: online,
      meet_room: online || meetRoom,
      allow_paid: allowPaid,
      room: !repeat && !online ? room?.room : undefined,
      repeat: ["none", "weekly", "biweekly"][repeat],
      ...meetingInput(meeting),
      ...(online || meetRoom ? {} : { epic: null }),
    })
    if (error) {
      toast.error(error)
      throw new Error(error)
    }
    if ("standing_meeting" in result!) {
      if (result.errors.length)
        toast.warning(`已建立，但沒訂到：${result.errors.join("；")}`)
      else
        toast.success(
          result.booked
            ? `已建立，先訂好 ${result.booked} 場`
            : "已建立，開會前 7 天會自動訂"
        )
      return
    }
    toast.success(
      result!.room
        ? `已借 ${result!.room}，邀請信寄出中`
        : "已開線上會議，邀請信寄出中"
    )
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${dayLabel(date)} ${start} 到 ${end}`}
      size="wide"
      submitLabel={repeat ? "新增" : online ? "開會議" : "預約"}
      pendingLabel={repeat ? "新增中…" : "預約中…"}
      onSubmit={submit}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="book-duration">時長</Label>
        <Select
          value={String(minutes)}
          onValueChange={(next) => setMinutes(Number(next))}
          items={durations.map((m) => ({
            value: String(m),
            label: `${m} 分鐘`,
          }))}
        >
          <SelectTrigger id="book-duration" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {durations.map((m) => (
              <SelectItem key={m} value={String(m)}>
                {m} 分鐘
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="book-repeat">重複</Label>
        <Select
          value={String(repeat)}
          onValueChange={(next) => setRepeat(Number(next))}
          items={[
            { value: "0", label: "不重複" },
            { value: "1", label: "每週" },
            { value: "2", label: "隔週" },
          ]}
        >
          <SelectTrigger id="book-repeat" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="0">不重複</SelectItem>
            <SelectItem value="1">每週</SelectItem>
            <SelectItem value="2">隔週</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {!onlineOnly && (
        <>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="book-online">只開線上會議，不借教室</Label>
            <Switch
              id="book-online"
              checked={online}
              onCheckedChange={setOnline}
            />
          </div>
          {!repeat &&
            !online &&
            (room ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="book-room">教室</Label>
                <Select
                  value={room.room}
                  onValueChange={(next) => setChosen(next)}
                  items={rooms.map((open) => ({
                    value: open.room,
                    label: `${open.room}（${open.paid ? "付費" : "免費"}）`,
                  }))}
                >
                  <SelectTrigger id="book-room" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {rooms.map((open) => (
                      <SelectItem key={open.room} value={open.room}>
                        {open.room}（{open.paid ? "付費" : "免費"}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <p className="text-destructive">這段時間沒有教室從頭到尾都空著</p>
            ))}
          {!online && (
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="book-meet">開線上會議室</Label>
              <Switch
                id="book-meet"
                checked={meetRoom}
                onCheckedChange={setMeetRoom}
              />
            </div>
          )}
          {!repeat && !online && room?.paid && (
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="book-paid">同意付費</Label>
              <Switch
                id="book-paid"
                checked={allowPaid}
                onCheckedChange={setAllowPaid}
              />
            </div>
          )}
        </>
      )}
      <MeetingFields
        value={meeting}
        onChange={setMeeting}
        groups={groups}
        members={members}
        syncOnly={repeat > 0}
        noEpic={!online && !meetRoom}
      />
    </FormDialog>
  )
}
