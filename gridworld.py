"""The two NeuroLab gridworlds, for running the code from the "PyTorch code" panel on your own computer.

    import gridworld
    env = gridworld.make("traps")      # or "gridworld"
    state = env.reset()                # a new random map: 14 numbers the robot can see (see observe)
    state, reward, done = env.step(3)  # moves: 0 up, 1 down, 2 left, 3 right

Every call to reset() builds a new map with the star, the starting square, walls and traps in new places,
so the robot has to learn a general rule. Same rules as the page: reaching the star gives +1, a trap gives -1,
every other move costs 0.02, walls and edges stop the robot, and a game ends after 5 x size moves.
"""
import random

MOVES = [(-1, 0), (1, 0), (0, -1), (0, 1)]     # up, down, left, right
ENVIRONMENTS = {
    'gridworld': dict(size=6, walls=8, traps=0),
    'traps': dict(size=6, walls=3, traps=5),
}


class Gridworld:
    def __init__(self, name):
        self.spec = ENVIRONMENTS[name]
        self.size = self.spec['size']
        self.max_steps = self.size * 5

    def _inside(self, r, c):
        return 0 <= r < self.size and 0 <= c < self.size

    def _reachable(self):
        seen, todo = {self.start}, [self.start]
        while todo:
            r, c = todo.pop()
            if (r, c) == self.goal:
                return True
            for dr, dc in MOVES:
                cell = (r + dr, c + dc)
                if self._inside(*cell) and cell not in self.walls and cell not in self.traps and cell not in seen:
                    seen.add(cell)
                    todo.append(cell)
        return False

    def _new_map(self):
        cells = [(r, c) for r in range(self.size) for c in range(self.size)]
        while True:
            random.shuffle(cells)
            self.goal, self.start = cells[0], cells[1]
            if abs(self.goal[0] - self.start[0]) + abs(self.goal[1] - self.start[1]) < 3:
                continue
            n, t = self.spec['walls'], self.spec['traps']
            self.walls, self.traps = set(cells[2:2 + n]), set(cells[2 + n:2 + n + t])
            if self._reachable():
                return

    def observe(self):
        """14 numbers: how far the star is (up/down, left/right), then for the up, down, left and right neighbours:
        blocked (wall or edge), trap, already visited."""
        r, c = self.position
        span = self.size - 1
        blocked, trap, visited = [], [], []
        for dr, dc in MOVES:
            cell = (r + dr, c + dc)
            inside = self._inside(*cell)
            blocked.append(1.0 if not inside or cell in self.walls else 0.0)
            trap.append(1.0 if inside and cell in self.traps else 0.0)
            visited.append(1.0 if inside and cell in self.seen else 0.0)
        return [(self.goal[0] - r) / span, (self.goal[1] - c) / span] + blocked + trap + visited

    def reset(self):
        self._new_map()
        self.position = self.start
        self.seen = {self.start}
        self.steps = 0
        return self.observe()

    def step(self, move):
        dr, dc = MOVES[move]
        cell = (self.position[0] + dr, self.position[1] + dc)
        if self._inside(*cell) and cell not in self.walls:
            self.position = cell
        self.seen.add(self.position)
        self.steps += 1
        state = self.observe()
        if self.position == self.goal:
            return state, 1.0, True
        if self.position in self.traps:
            return state, -1.0, True
        return state, -0.02, self.steps >= self.max_steps


def make(name):
    return Gridworld(name)