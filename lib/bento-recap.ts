// The year's lunch in review, one member at a time. Every number a card
// shows is about the member and is made fair first: a rate per order the
// member joined, not a count that grows with how often the lab ordered, and
// a dish is a dish at one restaurant (pork chop rice at two places is two dishes).
// Pure: the action loads the rows, this turns them into cards.

/** The recap is open every December, Taipei time; null the rest of the year. */
export function recapYear(now: Date = new Date()) {
  const taipei = new Date(now.getTime() + 8 * 60 * 60 * 1000)
  return taipei.getUTCMonth() === 11 ? taipei.getUTCFullYear() : null
}

export type RecapLine = {
  userId: string
  menuItemId: string | null
  name: string
  price: number
  createdAt: Date
}

export type RecapOrder = {
  id: string
  date: string
  createdAt: Date
  restaurantId: string
  restaurant: string
  lines: RecapLine[]
}

export type RecapRating = {
  menuItemId: string
  restaurantId: string
  restaurant: string
  score: number
}

/** Members compared with must have joined this many orders. */
export const PEERS_MIN_ORDERS = 10
/** A doppelganger must have shared this many orders with the member. */
export const TWIN_MIN_SHARED = 15

/** Drops the branch name and the notes after the restaurant's own name. */
export function shortRestaurant(name: string) {
  const cut = name
    .replace(/[（(][^）)]*[）)]/g, "")
    .split(/[：:-]/)[0]
    .trim()
  const [first, ...rest] = cut.split(/\s+/)
  return rest.length > 0 && /[一-鿿]/.test(first) ? first : cut
}

/** Drops the bracketed subsidy note: it is not part of the dish. */
export function shortDish(name: string) {
  return name.replace(/[（(]補\d+[）)]/g, "").trim()
}

const dishKey = (order: RecapOrder, line: RecapLine) =>
  `${order.restaurantId}\u0000${line.name}`

/** Share of the others whose value is below the member's, 0 to 100. */
function beats(mine: number, others: number[]) {
  if (others.length === 0) return null
  return Math.round(
    (100 * others.filter((value) => value < mine).length) / others.length
  )
}

/** 1-based rank of the member's value among everyone's, highest first. */
function rankOf(mine: number, all: number[]) {
  return all.filter((value) => value > mine).length + 1
}

export function buildRecap({
  year,
  me,
  orders: unsorted,
  ratings,
  names,
}: {
  year: number
  me: string
  /** The year's sent orders, every member's lines. */
  orders: RecapOrder[]
  /** The member's own stars. */
  ratings: RecapRating[]
  names: Map<string, string>
}) {
  const orders = [...unsorted].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.createdAt.getTime() - b.createdAt.getTime()
  )
  // Per member: the orders joined and the dishes picked in each.
  const joined = new Map<string, Map<string, Set<string>>>()
  const firsts = new Map<string, number>()
  const eaters = new Map<string, Set<string>>()
  for (const order of orders) {
    let first: RecapLine | undefined
    for (const line of order.lines) {
      const mine = joined.get(line.userId) ?? new Map<string, Set<string>>()
      joined.set(line.userId, mine)
      const dishes = mine.get(order.id) ?? new Set<string>()
      mine.set(order.id, dishes)
      dishes.add(dishKey(order, line))
      const who = eaters.get(dishKey(order, line)) ?? new Set<string>()
      who.add(line.userId)
      eaters.set(dishKey(order, line), who)
      if (!first || line.createdAt < first.createdAt) first = line
    }
    if (first) firsts.set(first.userId, (firsts.get(first.userId) ?? 0) + 1)
  }

  const lab = labCard(orders)
  const mine = joined.get(me)
  if (!mine) return { year, me: null, lab }

  const peers = [...joined.keys()].filter(
    (userId) => (joined.get(userId)?.size ?? 0) >= PEERS_MIN_ORDERS
  )
  const others = peers.filter((userId) => userId !== me)
  const myLines = orders.flatMap((order) =>
    order.lines
      .filter((line) => line.userId === me)
      .map((line) => ({ order, line }))
  )

  // The dish, at one restaurant, ordered most.
  const counts = new Map<
    string,
    { restaurant: string; dish: string; count: number }
  >()
  for (const { order, line } of myLines) {
    const key = dishKey(order, line)
    const entry = counts.get(key) ?? {
      restaurant: order.restaurant,
      dish: line.name,
      count: 0,
    }
    entry.count += 1
    counts.set(key, entry)
  }
  const favorite = [...counts.values()].sort(
    (a, b) => b.count - a.count || a.dish.localeCompare(b.dish)
  )[0]

  // Rate of orders where a member picked something new to them.
  const newRate = (userId: string) => {
    const seen = new Set<string>()
    let fresh = 0
    let total = 0
    for (const order of orders) {
      const dishes = joined.get(userId)?.get(order.id)
      if (!dishes) continue
      total += 1
      if ([...dishes].some((dish) => !seen.has(dish))) fresh += 1
      for (const dish of dishes) seen.add(dish)
    }
    return { fresh, total, rate: total ? fresh / total : 0 }
  }
  const adventure = newRate(me)

  // Rate of joined orders where the member was the first to order.
  const firstRate = (userId: string) =>
    (firsts.get(userId) ?? 0) / (joined.get(userId)?.size ?? 1)

  // The longest run of the year's orders joined without a miss.
  const streakOf = (userId: string) => {
    let best = 0
    let run = 0
    for (const order of orders) {
      run = joined.get(userId)?.has(order.id) ? run + 1 : 0
      best = Math.max(best, run)
    }
    return best
  }
  const streak = streakOf(me)

  // Among the shared orders, how often two members picked the same dish.
  let twin: { name: string; every: number } | null = null
  let twinRate = 0
  let twinShared = 0
  for (const userId of joined.keys()) {
    if (userId === me) continue
    const theirs = joined.get(userId)!
    let shared = 0
    let same = 0
    for (const [orderId, dishes] of mine) {
      const other = theirs.get(orderId)
      if (!other) continue
      shared += 1
      if ([...dishes].some((dish) => other.has(dish))) same += 1
    }
    if (shared < TWIN_MIN_SHARED || same === 0) continue
    const rate = same / shared
    if (rate > twinRate || (rate === twinRate && shared > twinShared)) {
      twinRate = rate
      twinShared = shared
      twin = {
        name: names.get(userId) ?? "",
        every: Math.max(1, Math.round(1 / rate)),
      }
    }
  }

  // Dishes nobody else ordered this year, priciest first.
  const solo = [...counts.entries()]
    .filter(([key]) => eaters.get(key)?.size === 1)
    .map(([key, entry]) => ({
      ...entry,
      price: Math.max(
        ...myLines
          .filter(({ order, line }) => dishKey(order, line) === key)
          .map(({ line }) => line.price)
      ),
    }))
    .sort((a, b) => b.price - a.price)

  // The member's own stars, per restaurant, for dishes eaten this year.
  const eaten = new Set(myLines.map(({ line }) => line.menuItemId))
  const byRestaurant = new Map<string, { name: string; scores: number[] }>()
  for (const rating of ratings) {
    if (!eaten.has(rating.menuItemId)) continue
    const entry = byRestaurant.get(rating.restaurantId) ?? {
      name: rating.restaurant,
      scores: [],
    }
    entry.scores.push(rating.score)
    byRestaurant.set(rating.restaurantId, entry)
  }
  const rated = [...byRestaurant.entries()]
    .filter(([, entry]) => entry.scores.length >= 2)
    .map(([restaurantId, entry]) => ({
      restaurantId,
      name: entry.name,
      dishes: entry.scores.length,
      average:
        entry.scores.reduce((sum, score) => sum + score, 0) /
        entry.scores.length,
      orders: [...mine.keys()].filter(
        (orderId) =>
          orders.find((order) => order.id === orderId)?.restaurantId ===
          restaurantId
      ).length,
    }))
    .sort((a, b) => b.average - a.average || b.dishes - a.dishes)
  const top = rated[0]
  const bottom = rated.at(-1)

  const sequence = orders.map((order) => mine.has(order.id))
  const attendance = (userId: string) =>
    (joined.get(userId)?.size ?? 0) / orders.length

  return {
    year,
    me: {
      joined: mine.size,
      orders: orders.length,
      dishes: myLines.length,
      kinds: counts.size,
      spent: myLines.reduce((sum, { line }) => sum + line.price, 0),
      favorite: favorite && {
        restaurant: shortRestaurant(favorite.restaurant),
        dish: shortDish(favorite.dish),
        count: favorite.count,
      },
      rating: top && {
        top: {
          restaurant: shortRestaurant(top.name),
          average: Math.round(top.average * 10) / 10,
          dishes: top.dishes,
        },
        bottom:
          bottom && bottom !== top && bottom.average < top.average
            ? {
                restaurant: shortRestaurant(bottom.name),
                average: Math.round(bottom.average * 10) / 10,
                dishes: bottom.dishes,
                orders: bottom.orders,
              }
            : null,
      },
      adventure: {
        fresh: adventure.fresh,
        joined: adventure.total,
        percent: Math.round(adventure.rate * 100),
        beats: peers.includes(me)
          ? beats(
              adventure.rate,
              others.map((userId) => newRate(userId).rate)
            )
          : null,
        peers: peers.length,
      },
      solo: {
        count: solo.length,
        examples: solo.slice(0, 3).map((entry) => ({
          restaurant: shortRestaurant(entry.restaurant),
          dish: shortDish(entry.dish),
        })),
      },
      first: {
        count: firsts.get(me) ?? 0,
        every:
          (firsts.get(me) ?? 0) > 0
            ? Math.max(1, Math.round(1 / firstRate(me)))
            : null,
        rank: peers.includes(me)
          ? rankOf(firstRate(me), peers.map(firstRate))
          : null,
        peers: peers.length,
      },
      twin,
      attendance: {
        sequence,
        percent: Math.round((100 * mine.size) / orders.length),
        streak,
        streakRank: peers.includes(me)
          ? rankOf(streak, peers.map(streakOf))
          : null,
        peersPercent: peers.length
          ? Math.round(
              (100 *
                peers.reduce((sum, userId) => sum + attendance(userId), 0)) /
                peers.length
            )
          : null,
        peers: peers.length,
      },
      title: titleOf(
        favorite?.count ?? 0,
        favorite && shortDish(favorite.dish),
        adventure.rate
      ),
    },
    lab,
  }
}

/** The closing line: the favorite when it stands out, otherwise a habit. */
function titleOf(count: number, dish: string | undefined, adventure: number) {
  if (dish && count >= 3) return `${dish}守門員`
  if (adventure >= 0.8) return "菜單探險家"
  return "便當常客"
}

/** The whole lab's year: the same for everyone. */
function labCard(orders: RecapOrder[]) {
  const lines = orders.flatMap((order) =>
    order.lines.map((line) => ({ order, line }))
  )
  const tally = <T>(items: T[], key: (item: T) => string) => {
    const counts = new Map<string, { item: T; count: number }>()
    for (const item of items) {
      const entry = counts.get(key(item)) ?? { item, count: 0 }
      entry.count += 1
      counts.set(key(item), entry)
    }
    return [...counts.values()].sort((a, b) => b.count - a.count)[0]
  }
  const restaurant = tally(orders, (order) => order.restaurantId)
  const dish = tally(lines, ({ order, line }) => dishKey(order, line))
  const days = new Map<string, { batches: number; dishes: number }>()
  for (const order of orders) {
    const day = days.get(order.date) ?? { batches: 0, dishes: 0 }
    day.batches += 1
    day.dishes += order.lines.length
    days.set(order.date, day)
  }
  const busiest = [...days.entries()].sort(
    ([, a], [, b]) => b.batches - a.batches || b.dishes - a.dishes
  )[0]
  return {
    orders: orders.length,
    dishes: lines.length,
    spent: lines.reduce((sum, { line }) => sum + line.price, 0),
    restaurant: restaurant && {
      name: shortRestaurant(restaurant.item.restaurant),
      count: restaurant.count,
    },
    dish: dish && {
      restaurant: shortRestaurant(dish.item.order.restaurant),
      dish: shortDish(dish.item.line.name),
      count: dish.count,
    },
    busiest: busiest && {
      date: busiest[0],
      batches: busiest[1].batches,
      dishes: busiest[1].dishes,
    },
  }
}

export type Recap = ReturnType<typeof buildRecap>
