"""The two NeuroLab gridworlds, for running the code from the "PyTorch code" panel on your own computer.

    import gridworld
    env = gridworld.make("traps", random_traps=True)   # or "gridworld"
    state = env.reset()                # a random starting square: [row, column], each scaled to between -1 and 1
    state, reward, done = env.step(3)  # moves: 0 up, 1 down, 2 left, 3 right

Same rules as the page: reaching the star gives +1, a trap gives -1, every other move costs 0.02,
walls stop the robot, and a game ends after 5 x size moves.
"""
import random

MOVES = [(-1, 0), (1, 0), (0, -1), (0, 1)]     # up, down, left, right
ENVIRONMENTS = {
    'gridworld': dict(size=6, goal=(5, 5), start=(0, 0), walls={(1, 3), (2, 3), (3, 3), (4, 3), (5, 3)}, traps=set(), random_traps=0),
    'traps': dict(size=7, goal=(6, 6), start=(0, 0), walls=set(), random_traps=8,
                  traps={(0, 2), (1, 4), (2, 1), (2, 3), (3, 5), (4, 2), (4, 4), (5, 1)}),
}


class Gridworld:
    def __init__(self, name, random_traps=False):
        spec = ENVIRONMENTS[name]
        self.size, self.goal, self.walls = spec['size'], spec['goal'], spec['walls']
        self.max_steps = self.size * 5
        self.traps = set(spec['traps'])
        if random_traps and spec['random_traps']:
            self.traps = self._shuffled(spec)
        self.starts = [(r, c) for r in range(self.size) for c in range(self.size)
                       if (r, c) != self.goal and (r, c) not in self.traps and (r, c) not in self.walls]

    def _solvable(self, traps):
        free = {(r, c) for r in range(self.size) for c in range(self.size) if (r, c) not in traps and (r, c) not in self.walls}
        seen, todo = {self.goal}, [self.goal]
        while todo:
            r, c = todo.pop()
            for dr, dc in MOVES:
                cell = (r + dr, c + dc)
                if cell in free and cell not in seen:
                    seen.add(cell)
                    todo.append(cell)
        return seen == free

    def _shuffled(self, spec):
        cells = [(r, c) for r in range(self.size) for c in range(self.size)
                 if (r, c) != self.goal and (r, c) != spec['start'] and (r, c) not in self.walls]
        for _ in range(200):
            traps = set(random.sample(cells, spec['random_traps']))
            if self._solvable(traps):
                return traps
        return set(spec['traps'])

    def observe(self):
        return [2 * self.position[0] / (self.size - 1) - 1, 2 * self.position[1] / (self.size - 1) - 1]

    def reset(self):
        self.position = random.choice(self.starts)
        self.steps = 0
        return self.observe()

    def step(self, move):
        dr, dc = MOVES[move]
        row = min(self.size - 1, max(0, self.position[0] + dr))
        column = min(self.size - 1, max(0, self.position[1] + dc))
        if (row, column) not in self.walls:
            self.position = (row, column)
        self.steps += 1
        state = self.observe()
        if self.position == self.goal:
            return state, 1.0, True
        if self.position in self.traps:
            return state, -1.0, True
        return state, -0.02, self.steps >= self.max_steps


def make(name, random_traps=False):
    return Gridworld(name, random_traps)