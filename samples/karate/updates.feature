Feature: Change demo items
  Background:
    * def base = 'https://demo.invalid/api/'
    * url base

  Scenario: Replace, modify and delete
    * def id = 7
    * def payload = { name: 'demo', active: true }
    Given path 'items', id
    And param expand = 'details'
    And header X-Demo = 'sample'
    And request payload
    When method PUT
    Then status 200
    And match response.id == id
    And match response.name == '#string'
    And match response.id == '#number'
    And match response.active == '#boolean'
    * def saved = response.id
    Given path 'items', saved
    And request { active: false }
    When method patch
    Then status 200
    And assert response.active == false
    Given path 'items', saved
    When method delete
    Then status 204

  Scenario: Check collection
    Given path 'items'
    When method get
    Then status 200
    And match response == '#array'
    And match response[0] == '#object'
    And match response[0].note == '#null'
