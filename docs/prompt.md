# Prompt

## Prompt 3
cerate a folder proxy
-> docs
-> books
-> user
-> client
-> proxy
    -> nginx.conf
Then help to do the routing it will be simple 
frontend will call the backend and nginx will be in the middle
then it will route the req to the specific service 
and then it will foroward the response to client

## Prompt 2
now frontend setup
a simple HTML Css ts server setup
very simple
folder structure
-> docs
-> books
-> user
-> client
    -> index.html
    -> script.ts
    -> styles.css (if required)

This frontend server will run on port 3000

## Prompt 1
At first read docs/context.md 
then create the claude.md and update that

Create as follows
### 1. Books Service
A simple express service running on port 8000
folder structure
-> docs
-> books
    -> index.ts
it will contain a single API
/books -> this api will returen all the books present in the library
we will use no db here so in the file storage we will store all the books in a array of string in index.ts

### 2. User Service
A simple express service running on port 8001
folder structure
-> docs
-> books
    -> index.ts
-> user
    -> index.ts
it will contain a single API
/users -> this api will returen all the users. we will use no db here so in the file storage we will store all the users in a array of string in index.ts



