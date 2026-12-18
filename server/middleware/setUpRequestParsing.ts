import express, { Router } from 'express'

export default function setUpWebRequestParsing(): Router {
  const router = express.Router()
  // The page that saves a workbook has a choice for each scheme no longer in it, and up to 1,000 schemes can be loaded
  router.use(express.urlencoded({ extended: false, parameterLimit: 2000 }))
  return router
}
