"""Start the local NeuroLab server with a Gmail sender held in memory."""
import os
import re
import smtplib
import socket
import ssl
import sys
import tkinter as tk
from threading import Thread
from tkinter import ttk


def launch_server(port):
    # pythonw has no console. Some libraries expect writable streams even
    # before the app starts, including Uvicorn's color detection.
    if sys.stdout is None:
        sys.stdout = open(os.devnull, 'w')
    if sys.stderr is None:
        sys.stderr = open(os.devnull, 'w')
    import uvicorn
    server = uvicorn.Server(uvicorn.Config('server:app', host='127.0.0.1', port=port))
    worker = Thread(target=server.run, daemon=True)
    worker.start()
    return server, worker


def main(sender_address=''):
    root = tk.Tk()
    root.title('NeuroLab | Email setup')
    root.resizable(False, False)
    pane = ttk.Frame(root, padding=24)
    pane.pack()
    ttk.Label(pane, text='Start NeuroLab with email', font=('Segoe UI', 15, 'bold')).pack(anchor='w')
    ttk.Label(pane, text='Use a separate Gmail account. Families will see this address.').pack(anchor='w', pady=(6, 18))
    ttk.Label(pane, text='Sender Gmail address').pack(anchor='w')
    address = ttk.Entry(pane, width=48)
    address.insert(0, sender_address)
    address.pack(fill='x', pady=(4, 12))
    ttk.Label(pane, text='16-character Google app password').pack(anchor='w')
    password = ttk.Entry(pane, show='*')
    password.pack(fill='x', pady=(4, 12))
    status = ttk.Label(pane, text='Starting NeuroLab…', wraplength=370)
    status.pack(anchor='w', pady=6)

    def start():
        sender = address.get().strip()
        secret = ''.join(password.get().split())
        if not re.fullmatch(r'[A-Za-z0-9.]+@gmail[.]com', sender, re.I) or len(secret) != 16:
            status.config(text='Enter a Gmail address and a 16-character Google app password.')
            return
        button.config(state='disabled')
        status.config(text='Checking the sender with Google...')
        root.update_idletasks()
        try:
            with smtplib.SMTP_SSL('smtp.gmail.com', 465, timeout=12, context=ssl.create_default_context()) as mail:
                mail.login(sender, secret)
        except smtplib.SMTPAuthenticationError:
            password.delete(0, 'end')
            button.config(state='normal')
            status.config(text='Google declined this login. Use an app password for the sender above.')
            return
        except (OSError, smtplib.SMTPException, ValueError):
            password.delete(0, 'end')
            button.config(state='normal')
            status.config(text='Could not sign in. Check your internet connection and the app password.')
            return
        os.environ.update(NEUROLAB_SMTP_HOST='smtp.gmail.com', NEUROLAB_SMTP_USER=sender,
                          NEUROLAB_SMTP_PASSWORD=secret, NEUROLAB_MAIL_FROM=sender)
        password.delete(0, 'end')
        password.config(state='disabled')
        address.config(state='disabled')
        root.title('NeuroLab | Email connected')
        status.config(text=f'Gmail connected. Open http://localhost:{port}/\nKeep this window open while using NeuroLab.')
        button.config(text='Connected · Minimize', state='normal', command=root.iconify)

    button = ttk.Button(pane, text='Check sender and start', command=start, state='disabled')
    button.pack(fill='x', pady=(8,0))
    root.update_idletasks()
    left = max(0, (root.winfo_screenwidth() - root.winfo_reqwidth()) // 2)
    top = max(0, (root.winfo_screenheight() - root.winfo_reqheight()) // 2)
    root.geometry(f'+{left}+{top}')
    root.attributes('-topmost', True)
    root.after(8000, lambda: root.attributes('-topmost', False))
    (password if sender_address else address).focus()
    root.update_idletasks()
    with socket.socket() as check:
        port = 8001 if check.connect_ex(('127.0.0.1', 8000)) == 0 else 8000
    server, worker = launch_server(port)

    def check_startup():
        if not worker.is_alive():
            status.config(text=f'Could not start NeuroLab on port {port}. Close other servers and try again.')
        elif server.started:
            status.config(text='Server ready. Your password is kept in memory only.')
            button.config(state='normal')
        else:
            root.after(300, check_startup)

    check_startup()
    try:
        root.mainloop()
    finally:
        server.should_exit = True
        worker.join(timeout=3)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '')
