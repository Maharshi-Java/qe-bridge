@api @read
Feature: Read demo items
  Background:
    * url 'https://demo.invalid'

  @smoke
  Scenario: Read one item
    Given path 'items', 1
    When method get
    Then status 200
    And match response.id == 1
